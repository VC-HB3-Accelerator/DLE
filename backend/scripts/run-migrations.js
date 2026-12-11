/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

const fs = require('fs').promises;
const path = require('path');
require('dotenv').config();
const { getPool } = require('../db');
const pool = getPool();
const logger = require('../utils/logger');
const MIGRATION_LOCK_ID = 7020241001;

// Читаем ключ шифрования из файла
async function getEncryptionKey() {
  try {
    const keyPath = '/app/ssl/keys/full_db_encryption.key';
    const key = await fs.readFile(keyPath, 'utf8');
    return key.trim();
  } catch (error) {
    logger.error('Ошибка чтения ключа шифрования:', error);
    throw new Error('Не удалось прочитать ключ шифрования');
  }
}

function extractUpSql(fileContent) {
  const upMarker = '-- UP Migration';
  const downMarker = '-- DOWN Migration';
  const markerIndex = fileContent.indexOf(upMarker);
  const markerNewline = markerIndex === -1 ? -1 : fileContent.indexOf('\n', markerIndex);
  const start = markerIndex === -1
    ? 0
    : (markerNewline === -1 ? fileContent.length : markerNewline + 1);
  const downIndex = fileContent.indexOf(downMarker, start);
  return fileContent
    .substring(start, downIndex === -1 ? fileContent.length : downIndex)
    .replace(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;\s*$/gim, '')
    .trim();
}

function splitExtensionCommands(sql) {
  const commands = [];
  const remainingSql = sql.replace(
    /CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+(?:"[^"]+"|\w+)\s*;?/gi,
    (match) => {
      commands.push(match.replace(/;?\s*$/, ''));
      return '';
    }
  );
  return { commands, sql: remainingSql.trim() };
}

function isNoTransactionMigration(fileContent) {
  return /^\s*--\s*migrate:no-transaction\s*$/im.test(fileContent);
}

function encryptionKeyFunctionSql(encryptionKey) {
  const escapedKey = String(encryptionKey).replace(/'/g, "''");
  return `
    CREATE OR REPLACE FUNCTION get_encryption_key()
    RETURNS TEXT AS $$
    BEGIN
      RETURN '${escapedKey}';
    END;
    $$ LANGUAGE plpgsql;
  `;
}

async function runPostMigrationSeeds() {
  const { seedLegalTemplates } = require('./seed/legalTemplatesSeed');
  const legal = await seedLegalTemplates();
  console.log(
    `[run-migrations] legal seed OK: templates +${legal.templatesInserted}/~${legal.templatesUpdated}/skip${legal.templatesSkipped || 0}, ` +
      `published +${legal.publishedInserted}/~${legal.publishedUpdated}/skip${legal.publishedSkipped || 0}`
  );

  const mirror = require('../services/aiAssistantRulesMirrorService');
  const mirrored = await mirror.mirrorAllExistingRules();
  console.log(`[run-migrations] assistant rules table OK: id=${mirrored.tableId} rows=${mirrored.count}`);

  const catalogFilters = require('../services/catalogFiltersService');
  const catalog = await catalogFilters.seedCatalogTerms();
  console.log(
    `[run-migrations] catalog seed: skipped=${Boolean(catalog.skipped)} ` +
      `reason=${catalog.reason || 'ok'} counts=${JSON.stringify(catalog.counts || {})}`
  );
}

async function runMigrations({
  poolInstance = pool,
  fsApi = fs,
  migrationsDir = path.join(__dirname, '../db/migrations'),
  encryptionKey,
  postMigration = runPostMigrationSeeds,
} = {}) {
  console.log('Запуск миграций...');
  const key = encryptionKey || await getEncryptionKey();
  const client = await poolInstance.connect();
  let lockHeld = false;

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    lockHeld = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS migrations (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      DELETE FROM migrations older
      USING migrations newer
      WHERE older.name = newer.name AND older.id > newer.id
    `);
    await client.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS migrations_name_uidx ON migrations (name)'
    );

    const { rows } = await client.query('SELECT name FROM migrations');
    const executedMigrations = new Set(rows.map((row) => row.name));
    const migrationFiles = (await fsApi.readdir(migrationsDir))
      .filter((file) => file.endsWith('.sql'))
      .sort((a, b) => {
        const numberDiff = parseInt(a.split('_')[0], 10) - parseInt(b.split('_')[0], 10);
        return numberDiff || a.localeCompare(b);
      });

    for (const file of migrationFiles) {
      if (executedMigrations.has(file)) continue;
      const fileContent = await fsApi.readFile(path.join(migrationsDir, file), 'utf8');
      const upSql = extractUpSql(fileContent);
      if (!upSql) {
        logger.warn(`Migration file ${file} has no executable UP SQL content. Skipping.`);
        continue;
      }

      logger.info(`Executing UP migration from ${file}...`);
      const noTransaction = isNoTransactionMigration(fileContent);
      const separated = splitExtensionCommands(upSql);
      for (const extensionSql of separated.commands) {
        await client.query(extensionSql);
        logger.info(`Extension command executed: ${extensionSql}`);
      }

      if (noTransaction) {
        await client.query(encryptionKeyFunctionSql(key));
        if (separated.sql) await client.query(separated.sql);
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [file]);
        logger.info(`Non-transactional migration ${file} executed successfully`);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(encryptionKeyFunctionSql(key));
        if (separated.sql) await client.query(separated.sql);
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        logger.info(`Migration ${file} executed successfully`);
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (_) { /* preserve original error */ }
        logger.error(`Error executing migration ${file}:`, error);
        throw error;
      }
    }

    const functionsDir = path.join(migrationsDir, 'functions');
    const hasFunctions = await fsApi.stat(functionsDir).then(() => true).catch(() => false);
    if (hasFunctions) {
      const functionFiles = (await fsApi.readdir(functionsDir))
        .filter((file) => file.endsWith('.sql'))
        .sort();
      for (const file of functionFiles) {
        await client.query(await fsApi.readFile(path.join(functionsDir, file), 'utf8'));
        logger.info(`Function ${file} executed successfully`);
      }
    }

    await postMigration();
    console.log('Все миграции успешно применены');
  } finally {
    if (lockHeld) {
      try { await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]); } catch (_) { /* connection close releases it */ }
    }
    client.release();
  }
}

async function main() {
  try {
    await runMigrations();
  } catch (error) {
    console.error('Ошибка при выполнении миграций:', error);
    process.exitCode = 1;
  } finally {
    try {
      await pool.end();
    } catch (error) {
      if (!/more than once/i.test(String(error?.message || error))) {
        console.error('Ошибка закрытия pool:', error);
        process.exitCode = 1;
      }
    }
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  MIGRATION_LOCK_ID,
  extractUpSql,
  splitExtensionCommands,
  isNoTransactionMigration,
  encryptionKeyFunctionSql,
  runMigrations,
};
