/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Инструменты CRM главного агента. Права — как у страниц ОС для того же пользователя:
 * видимость контактов, системные теги (личные агенту не отдаются), парсер, черновики
 * рассылки и статьи. Отправка рассылки и публикация сюда не входят.
 */

const { PERMISSIONS } = require('../shared/permissions');

const LIST_LIMIT = 50;
const MAX_IDS = 500;
const SYSTEM_TAG_TABLES = ['Теги клиентов', 'Client tags'];
const BROADCAST_DEFAULTS = Object.freeze({ warmupMode: true, delaySeconds: 60, warmupMax: 20 });

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.expose = status < 500;
  return error;
}

function query(hooks) {
  return hooks.query || require('../db').getQuery();
}

function encryptionKey(hooks) {
  return hooks.encryptionKey || require('../utils/encryptionUtils').getEncryptionKey();
}

function clampLimit(raw, fallback, max = LIST_LIMIT) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

function idList(raw, max = MAX_IDS) {
  const list = [...new Set((Array.isArray(raw) ? raw : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (list.length > max) throw fail('CRM_TOO_MANY', `Не больше ${max} id за вызов`);
  return list;
}

async function viewer(ownerUserId, hooks) {
  const owner = Number(ownerUserId);
  if (!Number.isInteger(owner) || owner <= 0) throw fail('OWNER_REQUIRED', 'Нет владельца беседы', 403);
  const resolver = hooks.accessResolver || require('./accessResolverService');
  const access = await resolver.resolveAccess(owner);
  if (!access) throw fail('ACCESS_DENIED', 'Нет доступа', 403);
  return { owner, access, resolver };
}

function requireThat(allowed, message) {
  if (!allowed) throw fail('ACCESS_DENIED', message, 403);
}

async function existingContactIds(ids, hooks, { skipBlocked = false } = {}) {
  if (!ids.length) return [];
  const { rows } = await query(hooks)(
    `SELECT id FROM users WHERE id = ANY($1::int[])${skipBlocked ? ' AND COALESCE(is_blocked, false) = false' : ''}`,
    [ids]
  );
  const found = new Set(rows.map((row) => Number(row.id)));
  return ids.filter((id) => found.has(id));
}

async function scopedContactIds(ctx, ids, hooks, opts) {
  const scoped = await ctx.resolver.filterContactIdsToScope(ctx.access, ids, ctx.owner);
  return existingContactIds(scoped.map(Number), hooks, opts);
}

async function selectContacts({ where, params, idx, editor, limit }, hooks) {
  const key = encryptionKey(hooks);
  const keyAt = idx;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const identity = (provider, primary) => `(SELECT decrypt_text(ui.provider_id_encrypted, $${keyAt})
      FROM user_identities ui
      WHERE ui.user_id = u.id AND ui.provider_encrypted = encrypt_text('${provider}', $${keyAt})${primary ? ' AND ui.is_primary = true' : ''}
      LIMIT 1)`;
  const { rows } = await query(hooks)(
    `SELECT u.id,
       CASE WHEN u.first_name_encrypted IS NULL OR u.first_name_encrypted = '' THEN NULL
            ELSE decrypt_text(u.first_name_encrypted, $${keyAt}) END AS first_name,
       CASE WHEN u.last_name_encrypted IS NULL OR u.last_name_encrypted = '' THEN NULL
            ELSE decrypt_text(u.last_name_encrypted, $${keyAt}) END AS last_name,
       ${identity('email', true)} AS email,
       ${identity('phone', true)} AS phone,
       ${identity('telegram', false)} AS telegram,
       ${identity('wallet', false)} AS wallet,
       u.is_blocked, u.created_at,
       ${editor
    ? 'COALESCE((SELECT array_agg(utl.tag_id ORDER BY utl.tag_id) FROM user_tag_links utl WHERE utl.user_id = u.id), ARRAY[]::int[])'
    : 'NULL::int[]'} AS system_tag_ids
     FROM users u
     ${whereSql}
     ORDER BY u.id DESC
     LIMIT $${keyAt + 1}`,
    [...params, key, limit]
  );
  return rows.map((row) => ({
    id: row.id,
    name: [row.first_name, row.last_name].filter(Boolean).join(' ').trim() || null,
    email: row.email || null,
    phone: row.phone || null,
    telegram: row.telegram || null,
    wallet: row.wallet || null,
    is_blocked: Boolean(row.is_blocked),
    created_at: row.created_at,
    ...(editor ? { system_tag_ids: row.system_tag_ids || [] } : {}),
  }));
}

async function applyPersonalNames(owner, contacts, editor, hooks) {
  const fields = hooks.contactViewerFields || require('./contactViewerFieldsService');
  await fields.applyOverlayToContacts(owner, contacts, encryptionKey(hooks), { isPlatformEditor: editor });
  for (const contact of contacts) {
    delete contact.system_name;
    delete contact.tag_ids;
    delete contact.crm_files;
  }
  return contacts;
}

async function searchContacts({ ownerUserId, query: text = '', systemTagIds = [], limit } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.hasActionPermission(ctx.access, PERMISSIONS.VIEW_CONTACTS), 'Нет права смотреть контакты');
  const editor = ctx.resolver.isPlatformEditor(ctx.access);
  const where = [];
  const params = [];
  let idx = ctx.resolver.appendContactsScopeWhere(ctx.access, ctx.owner, where, params, 1);

  const needle = String(text || '').trim().toLowerCase();
  if (needle) {
    const key = encryptionKey(hooks);
    where.push(`(
      LOWER(decrypt_text(u.first_name_encrypted, $${idx})) LIKE $${idx + 1}
      OR LOWER(decrypt_text(u.last_name_encrypted, $${idx})) LIKE $${idx + 1}
      OR EXISTS (SELECT 1 FROM user_identities ui
                 WHERE ui.user_id = u.id AND LOWER(decrypt_text(ui.provider_id_encrypted, $${idx})) LIKE $${idx + 1})
    )`);
    params.push(key, `%${needle}%`);
    idx += 2;
  }

  const tagIds = idList(systemTagIds, 20);
  if (tagIds.length) {
    requireThat(editor, 'Фильтр по системным тегам доступен только редактору');
    where.push(`u.id IN (
      SELECT utl.user_id FROM user_tag_links utl
      WHERE utl.tag_id = ANY($${idx}::int[])
      GROUP BY utl.user_id
      HAVING COUNT(DISTINCT utl.tag_id) = $${idx + 1}
    )`);
    params.push(tagIds, tagIds.length);
    idx += 2;
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countRes = await query(hooks)(`SELECT COUNT(*)::int AS total FROM users u ${whereSql}`, params);
  const contacts = await selectContacts({
    where, params, idx, editor, limit: clampLimit(limit, 20),
  }, hooks);
  await applyPersonalNames(ctx.owner, contacts, editor, hooks);
  for (const contact of contacts) delete contact.crm_comment;
  return { total: countRes.rows[0]?.total || 0, contacts };
}

async function loadSystemTags(hooks) {
  if (hooks.loadSystemTags) return hooks.loadSystemTags();
  const encryptedDb = require('./encryptedDatabaseService');
  const tables = await encryptedDb.getData('user_tables', {});
  const table = [...(tables || [])]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .find((t) => SYSTEM_TAG_TABLES.includes(String(t.name || '').trim()));
  if (!table) return [];
  const cols = await encryptedDb.getData('user_columns', { table_id: table.id });
  const nameCol = (cols || []).find((c) => c.options?.purpose === 'userTags')
    || (cols || []).find((c) => c.name === 'Название')
    || (cols || []).find((c) => c.name === 'Список тегов')
    || (cols || []).find((c) => c.type === 'text');
  const { rows } = await query(hooks)(
    `SELECT r.id,
       CASE WHEN cv.value_encrypted IS NULL THEN NULL ELSE decrypt_text(cv.value_encrypted, $2) END AS name
     FROM user_rows r
     LEFT JOIN user_cell_values cv ON cv.row_id = r.id AND cv.column_id = $3
     WHERE r.table_id = $1
     ORDER BY r.id`,
    [table.id, encryptionKey(hooks), nameCol?.id || null]
  );
  return rows.map((row) => ({ id: Number(row.id), name: row.name || `#${row.id}` }));
}

async function getContact({ ownerUserId, contactId } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.hasActionPermission(ctx.access, PERMISSIONS.VIEW_CONTACTS), 'Нет права смотреть контакты');
  const id = Number(contactId);
  if (!Number.isInteger(id) || id <= 0 || !(await ctx.resolver.canViewContact(ctx.access, id, ctx.owner))) {
    throw fail('NOT_FOUND', 'Контакт не найден', 404);
  }
  const editor = ctx.resolver.isPlatformEditor(ctx.access);
  const [contact] = await selectContacts({
    where: ['u.id = $1'], params: [id], idx: 2, editor, limit: 1,
  }, hooks);
  if (!contact) throw fail('NOT_FOUND', 'Контакт не найден', 404);

  const files = hooks.userContactFiles || require('./userContactFilesService');
  const extras = (await files.getContactExtrasMapForUserIds([id], encryptionKey(hooks)))[id] || {};
  contact.crm_comment = extras.comment ?? null;
  await applyPersonalNames(ctx.owner, [contact], editor, hooks);
  contact.comment = contact.crm_comment ?? null;
  delete contact.crm_comment;
  contact.link = extras.link || null;

  if (editor) {
    const ids = new Set(contact.system_tag_ids || []);
    contact.system_tags = (await loadSystemTags(hooks)).filter((tag) => ids.has(tag.id));
  }
  return { contact };
}

async function listSystemTags({ ownerUserId } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.hasActionPermission(ctx.access, PERMISSIONS.MANAGE_TAGS), 'Системные теги — только редактору');
  return { tags: await loadSystemTags(hooks) };
}

async function assignSystemTags({ ownerUserId, contactIds = [], tagIds = [] } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.hasActionPermission(ctx.access, PERMISSIONS.MANAGE_TAGS), 'Системные теги — только редактору');
  const wantedTags = idList(tagIds, 20);
  const wantedContacts = idList(contactIds);
  if (!wantedTags.length || !wantedContacts.length) throw fail('CRM_ARGS', 'Нужны contact_ids и tag_ids');

  const known = new Set((await loadSystemTags(hooks)).map((tag) => tag.id));
  const unknown = wantedTags.filter((id) => !known.has(id));
  if (unknown.length) throw fail('CRM_TAG_UNKNOWN', `Нет таких системных тегов: ${unknown.join(', ')}`);

  const contacts = await scopedContactIds(ctx, wantedContacts, hooks);
  if (!contacts.length) throw fail('NOT_FOUND', 'Нет доступных контактов', 404);
  const inserted = [];
  for (const userId of contacts) {
    for (const tagId of wantedTags) {
      const res = await query(hooks)(
        'INSERT INTO user_tag_links (user_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING user_id',
        [userId, tagId]
      );
      if (res?.rows?.length) inserted.push({ user_id: userId, tag_id: tagId });
    }
    if (hooks.notifyTags) hooks.notifyTags(userId);
    else require('../wsHub').broadcastTagsUpdate(null, userId);
  }
  return {
    contacts_updated: contacts.length,
    tag_ids: wantedTags,
    skipped_contact_ids: wantedContacts.filter((id) => !contacts.includes(id)),
    ...(inserted.length ? { undo: { kind: 'tag_links', label: `Теги у контактов (${contacts.length})`, pairs: inserted } } : {}),
  };
}

async function createContact({ ownerUserId, name, email, phone, telegram } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.canEditContacts(ctx.access), 'Нет права создавать контакты');
  const service = hooks.contactCreate || require('./contactCreateService');
  const result = await service.createContact(
    { name, email, phone, telegram },
    { creatorId: ctx.owner, creatorAccess: ctx.access }
  );
  return { attached: result.attached, contact: result.contact };
}

async function startParser({ ownerUserId, contactIds = [], force = true } = {}, hooks = {}) {
  void force;
  return startPropose({ ownerUserId, contactIds }, hooks);
}

async function parserJobs({ ownerUserId, jobId = null } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.canEditContacts(ctx.access), 'Недостаточно прав для парсера контактов');
  const propose = hooks.contactParsePropose || require('./contactParseProposeService');
  const legacy = hooks.siteParser || require('./contactSiteParserService');

  if (jobId != null && jobId !== '') {
    const run = await propose.getRun(jobId);
    if (run && proposeRunVisible(ctx, run)) {
      const brief = proposeRunBrief(run);
      return {
        run: brief,
        job: { id: brief.run_id, status: brief.status, total: brief.total, ...brief },
        report_path: brief.report_path,
        crm_written: false,
        results: [],
      };
    }
    const job = await legacy.getJob(jobId);
    if (!job || !ctx.resolver.canViewParserJob(ctx.access, job, ctx.owner)) {
      throw fail('NOT_FOUND', 'Задача парсера не найдена', 404);
    }
    const results = (job.results || []).slice(0, LIST_LIMIT).map((r) => ({
      contact_id: r.user_id,
      status: r.status,
      source_url: r.source_url,
      summary: r.summary_preview,
      error: r.error,
    }));
    const head = { ...job };
    delete head.results;
    return { job: head, results, legacy: true };
  }

  const runs = await propose.listRuns({ limit: 10 });
  const visibleRuns = runs.filter((run) => proposeRunVisible(ctx, run)).map(proposeRunBrief);
  return { runs: visibleRuns, jobs: visibleRuns, crm_written: false };
}

/** enrich_contact → propose (CRM не пишет; Accept — человек в отчёте). */
async function startPropose({ ownerUserId, contactIds = [] } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.canEditContacts(ctx.access), 'Недостаточно прав для enrich_contact');
  const wanted = idList(contactIds);
  if (!wanted.length) throw fail('CRM_ARGS', 'Нужны contact_ids');
  const contacts = await scopedContactIds(ctx, wanted, hooks);
  if (!contacts.length) throw fail('ACCESS_DENIED', 'Нет контактов в вашем скоупе', 403);
  const propose = hooks.contactParsePropose || require('./contactParseProposeService');
  const run = await propose.startRunForUserIds(contacts, {
    requestedBy: ctx.owner,
    trigger: 'orchestrator',
  });
  const runId = run.id;
  return {
    run_id: runId,
    status: run.status,
    total: run.total ?? contacts.length,
    skipped_contact_ids: wanted.filter((id) => !contacts.includes(id)),
    crm_written: false,
    report_path: `/contacts-list/parser/report?run_id=${runId}`,
    summary: `Propose #${runId}: ${contacts.length} контакт(ов). CRM не меняли — Accept в отчёте.`,
  };
}

function proposeRunVisible(ctx, run) {
  if (!run) return false;
  if (ctx.resolver.isPlatformEditor(ctx.access)) return true;
  return Number(run.requested_by) === Number(ctx.owner);
}

function proposeRunBrief(run) {
  const stats = run.stats && typeof run.stats === 'object' ? run.stats : {};
  return {
    run_id: run.id,
    status: run.status,
    total: run.total,
    processed: run.processed,
    succeeded: run.succeeded,
    failed: run.failed,
    skipped: run.skipped,
    proposals_count: run.proposals_count,
    stats: {
      propose_website: stats.propose_website || 0,
      propose_email: stats.propose_email || 0,
      review_identity: stats.review_identity || 0,
      ok: stats.ok || 0,
      ok_soft: stats.ok_soft || 0,
    },
    crm_written: false,
    report_path: `/contacts-list/parser/report?run_id=${run.id}`,
    error_summary: run.error_summary
      ? String(run.error_summary).slice(0, 500)
      : null,
    finished_at: run.finished_at || null,
  };
}

async function proposeStatus({ ownerUserId, runId = null } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.canEditContacts(ctx.access), 'Недостаточно прав для enrich_contact');
  const propose = hooks.contactParsePropose || require('./contactParseProposeService');
  if (runId != null && runId !== '') {
    const run = await propose.getRun(runId);
    if (!run || !proposeRunVisible(ctx, run)) {
      throw fail('NOT_FOUND', 'Propose-run не найден', 404);
    }
    return { run: proposeRunBrief(run) };
  }
  const runs = await propose.listRuns({ limit: 10 });
  const visible = runs.filter((run) => proposeRunVisible(ctx, run));
  return {
    runs: visible.map(proposeRunBrief),
    crm_written: false,
  };
}

async function listBroadcasts({ ownerUserId, limit } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.canBroadcast(ctx.access), 'Нет права на рассылки');
  const broadcast = hooks.broadcast || require('./broadcastService');
  const history = await broadcast.getHistory({
    limit: clampLimit(limit, 10, 20),
    senderId: ctx.access.dataScope === 'global' ? null : ctx.owner,
  });
  return {
    total: history.total,
    campaigns: (history.campaigns || []).map((c) => ({
      id: c.id,
      subject: c.subject,
      status: c.status,
      planned_recipients: c.planned_recipients,
      success_count: c.success_count,
      error_count: c.error_count,
      started_at: c.started_at,
      completed_at: c.completed_at,
    })),
  };
}

function broadcastPath(campaignId, recipientIds) {
  return `/contacts-list/broadcast?ids=${recipientIds.join(',')}&campaign=${campaignId}`;
}

async function createBroadcastDraft({
  ownerUserId,
  contactIds = [],
  subject = '',
  message = '',
  greeting = '',
  signature = '',
  channels = null,
  aiPersonalize = false,
  maxRecipients = null,
} = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  requireThat(ctx.resolver.canBroadcast(ctx.access), 'Нет права на рассылки');
  const body = String(message || '').trim();
  const title = String(subject || '').trim();
  if (!title || !body) throw fail('CRM_ARGS', 'Нужны subject и message');
  const wanted = idList(contactIds);
  if (!wanted.length) throw fail('CRM_ARGS', 'Нужны contact_ids');

  const recipients = await scopedContactIds(ctx, wanted, hooks, { skipBlocked: true });
  if (!recipients.length) throw fail('ACCESS_DENIED', 'Нет получателей в вашем scope контактов', 403);

  const useAi = aiPersonalize === true;
  if (useAi) {
    const agent = hooks.broadcastAgent || require('./broadcastAiAgentService');
    const settings = await agent.getSettings();
    if (!settings?.enabled) throw fail('CRM_AI_DISABLED', 'ИИ-агент рассылки выключен — персонализация недоступна');
  }

  const broadcast = hooks.broadcast || require('./broadcastService');
  const planned = Number.isInteger(Number(maxRecipients)) && Number(maxRecipients) > 0
    ? Math.min(Number(maxRecipients), recipients.length)
    : Math.min(BROADCAST_DEFAULTS.warmupMax, recipients.length);
  const campaign = await broadcast.createCampaign({
    senderId: ctx.owner,
    subject: title,
    message: body,
    greeting: String(greeting || '').trim(),
    signature: String(signature || '').trim(),
    recipientIds: recipients,
    warmupMode: BROADCAST_DEFAULTS.warmupMode,
    delaySeconds: BROADCAST_DEFAULTS.delaySeconds,
    maxRecipients: planned,
    aiPersonalize: useAi,
    channels: broadcast.normalizeBroadcastChannels(channels),
  });

  const prepare = async () => {
    const drafts = hooks.broadcastDrafts || require('./broadcastDraftService');
    try {
      await drafts.prepareCampaignDrafts({ campaignId: campaign.id, useAi });
    } catch (error) {
      await broadcast.interruptCampaign({
        campaignId: campaign.id,
        reason: error?.message || 'Ошибка подготовки черновиков',
      }).catch(() => {});
    }
  };
  (hooks.defer || setImmediate)(prepare);

  return {
    campaign_id: campaign.id,
    status: campaign.status,
    planned_recipients: campaign.planned_recipients,
    total_recipients: campaign.total_recipients,
    skipped_contact_ids: wanted.filter((id) => !recipients.includes(id)),
    sent: false,
    editor_path: broadcastPath(campaign.id, recipients),
  };
}

async function listPages({ ownerUserId, query: text = '', limit } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  const blog = hooks.blogAccess || require('./blogContentAccessService');
  requireThat(blog.canListPages(ctx.access), 'Нет права смотреть страницы');
  const where = ['COALESCE(is_system_template, false) = false'];
  const params = [];
  let idx = blog.appendPagesScopeWhere(ctx.access, ctx.owner, where, params, 1);
  const needle = String(text || '').trim();
  if (needle) {
    where.push(`title ILIKE $${idx++}`);
    params.push(`%${needle}%`);
  }
  const { rows } = await query(hooks)(
    `SELECT id, title, slug, status, visibility, show_in_blog, category, created_at, updated_at
     FROM admin_pages_simple
     WHERE ${where.join(' AND ')}
     ORDER BY id DESC
     LIMIT $${idx}`,
    [...params, clampLimit(limit, 20)]
  );
  return { pages: rows };
}

function articleHtml(text, escapeHtml) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const heading = /^(#{2,3})\s+(.+)$/.exec(block);
      if (heading && !block.includes('\n')) {
        const tag = heading[1].length === 2 ? 'h2' : 'h3';
        return `<${tag}>${escapeHtml(heading[2])}</${tag}>`;
      }
      return `<p>${block.split('\n').map(escapeHtml).join('<br>')}</p>`;
    })
    .join('');
}

async function createBlogDraft({ ownerUserId, title, text, summary = '' } = {}, hooks = {}) {
  const ctx = await viewer(ownerUserId, hooks);
  const blog = hooks.blogAccess || require('./blogContentAccessService');
  requireThat(blog.canCreatePage(ctx.access), 'Нет права создавать статьи');
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle || !String(text || '').trim()) throw fail('CRM_ARGS', 'Нужны title и text');

  const cardDraft = require('./orchCardDraft');
  const content = articleHtml(text, cardDraft.escapeHtml);
  const slug = await cardDraft.uniqueSlug(cleanTitle, hooks);
  const authorAddress = await blog.resolveAuthorAddress({ session: { userId: ctx.owner } });
  const cleanSummary = String(summary || '').trim();
  const { rows } = await query(hooks)(
    `INSERT INTO admin_pages_simple (
       author_address, title, summary, content, status, visibility, show_in_blog,
       is_system_template, slug, format, mime_type, storage_type,
       seo, settings, owner_user_id, owner_domain
     ) VALUES (
       $1,$2,$3,$4,'draft','public',TRUE,
       FALSE,$5,'html','text/html','embedded',
       $6::jsonb,$7::jsonb,$8,$9
     ) RETURNING id`,
    [
      authorAddress,
      cleanTitle,
      cleanSummary,
      content,
      slug,
      JSON.stringify({ title: cleanTitle, description: cleanSummary, keywords: [] }),
      JSON.stringify({ orch_source: 'lead_agent' }),
      ctx.owner,
      ctx.access.domain || null,
    ]
  );
  const pageId = rows[0].id;
  return {
    page_id: pageId,
    slug,
    status: 'draft',
    published: false,
    editor_path: `/content/create?edit=${pageId}&visibility=public&show_in_blog=1`,
  };
}

module.exports = {
  searchContacts,
  getContact,
  listSystemTags,
  assignSystemTags,
  createContact,
  startParser,
  parserJobs,
  startPropose,
  proposeStatus,
  listBroadcasts,
  createBroadcastDraft,
  listPages,
  createBlogDraft,
  articleHtml,
};
