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

/**
 * Запуск backend-тестов: каждый файл — отдельный процесс mocha.
 * Тесты подменяют модули через require.cache на уровне файла; в общем процессе
 * (и в mocha --parallel, где воркер переиспользуется) подмены ломают соседние файлы.
 *
 * yarn test                         — все tests/*.test.js
 * yarn test tests/a.test.js ...     — только указанные файлы
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const backendDir = path.resolve(__dirname, '..');
const testsDir = path.join(backendDir, 'tests');
const mochaBin = require.resolve('mocha/bin/mocha.js');

const files = process.argv.slice(2).length
  ? process.argv.slice(2).map((f) => path.resolve(process.cwd(), f))
  : fs.readdirSync(testsDir)
    .filter((f) => f.endsWith('.test.js'))
    .sort()
    .map((f) => path.join(testsDir, f));

const missing = files.filter((f) => !fs.existsSync(f));
if (missing.length) {
  console.error(`[run-tests] файлы не найдены:\n  ${missing.join('\n  ')}`);
  process.exit(2);
}

const results = [];
for (const file of files) {
  const rel = path.relative(backendDir, file);
  console.log(`\n===== ${rel}`);
  const started = Date.now();
  const r = spawnSync(process.execPath, [mochaBin, rel], {
    cwd: backendDir,
    stdio: 'inherit',
    env: process.env
  });
  results.push({
    rel,
    ok: r.status === 0,
    status: r.status,
    signal: r.signal,
    sec: ((Date.now() - started) / 1000).toFixed(1)
  });
}

const failed = results.filter((r) => !r.ok);
console.log('\n===== Итог по файлам');
for (const r of results) {
  const mark = r.ok ? 'OK  ' : 'FAIL';
  const why = r.ok ? '' : (r.signal ? ` (сигнал ${r.signal})` : ` (код ${r.status})`);
  console.log(`${mark} ${r.rel} ${r.sec}s${why}`);
}
console.log(`\nФайлов: ${results.length}, упало: ${failed.length}`);
process.exit(failed.length ? 1 : 0);
