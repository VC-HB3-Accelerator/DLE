/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Диспетчер: id из каталога → обёртка ОС. Пишущие вызовы — только после явного решения.
 */

const crypto = require('crypto');
const path = require('path');
const { assertTool } = require('./orchToolGate');
const consent = require('./orchConsent');
const ownerGuard = require('./orchOwnerGuard');

const toolEffects = require('./orchToolEffects');

const WRITE_TOOLS = new Set([
  'tables.create',
  'tables.add_columns',
  'tables.add_rows',
  'tables.enrich',
  'listing.create_draft',
  'store.create_draft',
  'card.publish',
  'listing.attach_media',
  'store.attach_media',
  'card.generate_slot',
  'crm.contacts.create',
  'crm.tags.assign',
  'site_parser.start_job',
  'propose.start',
  'broadcast.create_draft',
  'blog.create_draft',
  'media.generate',
  'memory.save',
  'listing.batch_start',
  'page.update',
  'tables.update_cells',
  'tables.delete_rows',
  'crm.contacts.update',
  'schedule.create',
]);

/** Ключ повтора — по всем аргументам: два разных запроса в одной задаче не совпадут. */
const ARGS_KEYED_TOOLS = new Set([
  'media.generate', 'listing.batch_start', 'memory.save',
  'page.update', 'tables.update_cells', 'tables.delete_rows', 'crm.contacts.update', 'schedule.create',
]);

const EDIT_TOOLS = {
  'page.read': (edit, args, ownerUserId, hooks) => edit.readPage({
    ownerUserId, pageId: args.page_id, offset: args.offset,
  }, hooks),
  'page.update': (edit, args, ownerUserId, hooks) => edit.updatePage({
    ownerUserId, pageId: args.page_id, title: args.title, summary: args.summary, edits: args.edits, text: args.text,
  }, hooks),
  'tables.update_cells': (edit, args, ownerUserId, hooks) => edit.updateCells({
    ownerUserId, tableId: args.table_id, cells: args.cells,
  }, hooks),
  'tables.delete_rows': (edit, args, ownerUserId, hooks) => edit.deleteRows({
    ownerUserId, tableId: args.table_id, rowIds: args.row_ids,
  }, hooks),
  'crm.contacts.update': (edit, args, ownerUserId, hooks) => edit.updateContact({
    ownerUserId, contactId: args.contact_id, name: args.name, comment: args.comment,
  }, hooks),
};

const CRM_TOOLS = {
  'crm.contacts.search': (crm, args, ownerUserId, hooks) => crm.searchContacts({
    ownerUserId, query: args.query, systemTagIds: args.system_tag_ids, limit: args.limit,
  }, hooks),
  'crm.contacts.get': (crm, args, ownerUserId, hooks) => crm.getContact({
    ownerUserId, contactId: args.contact_id,
  }, hooks),
  'crm.contacts.create': (crm, args, ownerUserId, hooks) => crm.createContact({
    ownerUserId, name: args.name, email: args.email, phone: args.phone, telegram: args.telegram,
  }, hooks),
  'crm.tags.list': (crm, args, ownerUserId, hooks) => crm.listSystemTags({ ownerUserId }, hooks),
  'crm.tags.assign': (crm, args, ownerUserId, hooks) => crm.assignSystemTags({
    ownerUserId, contactIds: args.contact_ids, tagIds: args.tag_ids,
  }, hooks),
  'site_parser.start_job': (crm, args, ownerUserId, hooks) => crm.startParser({
    ownerUserId, contactIds: args.contact_ids, force: args.force,
  }, hooks),
  'site_parser.get_job': (crm, args, ownerUserId, hooks) => crm.parserJobs({
    ownerUserId, jobId: args.job_id,
  }, hooks),
  'propose.start': (crm, args, ownerUserId, hooks) => crm.startPropose({
    ownerUserId, contactIds: args.contact_ids,
  }, hooks),
  'propose.status': (crm, args, ownerUserId, hooks) => crm.proposeStatus({
    ownerUserId, runId: args.run_id,
  }, hooks),
  'broadcast.list': (crm, args, ownerUserId, hooks) => crm.listBroadcasts({
    ownerUserId, limit: args.limit,
  }, hooks),
  'broadcast.create_draft': (crm, args, ownerUserId, hooks) => crm.createBroadcastDraft({
    ownerUserId,
    contactIds: args.contact_ids,
    subject: args.subject,
    message: args.message,
    greeting: args.greeting,
    signature: args.signature,
    channels: args.channels,
    aiPersonalize: args.ai_personalize,
    maxRecipients: args.max_recipients,
  }, hooks),
  'blog.list': (crm, args, ownerUserId, hooks) => crm.listPages({
    ownerUserId, query: args.query, limit: args.limit,
  }, hooks),
  'blog.create_draft': (crm, args, ownerUserId, hooks) => crm.createBlogDraft({
    ownerUserId, title: args.title, text: args.text, summary: args.summary,
  }, hooks),
};

const OS_TOOLS = {
  'media.list': (os, args, ownerUserId, hooks) => os.listMedia({
    ownerUserId, mediaType: args.media_type, query: args.query, limit: args.limit,
  }, hooks),
  'card.models': (os, args, ownerUserId, hooks) => os.listMediaModels({ kind: args.kind }, hooks),
  'broadcast.personalize': (os, args, ownerUserId, hooks) => os.personalizePreview({
    ownerUserId,
    contactId: args.contact_id,
    subject: args.subject,
    message: args.message,
    greeting: args.greeting,
    signature: args.signature,
  }, hooks),
};

/** Живой генератор кадра для ведущего: образец — из фото, приложенных к задаче. */
async function liveFrameHooks(args, ctx, hooks) {
  const media = require('./orchCardMedia');
  let reference = null;
  let hasJobRefs = false;
  if (ctx.jobId && !process.env.NODE_TEST_CONTEXT) {
    try {
      const job = await (hooks.jobStore || require('./orchJobStore')).getJob(ctx.jobId);
      if (ownerGuard.isOwnedBy(job, ctx.ownerUserId)) {
        const wanted = path.basename(String(args.reference_file || args.referenceFile || ''));
        const names = Array.isArray(job.plan?.reference_files) ? job.plan.reference_files : [];
        hasJobRefs = names.length > 0;
        const scoped = wanted && names.includes(wanted)
          ? { ...job, plan: { ...job.plan, reference_files: [wanted] } }
          : job;
        [reference = null] = await require('./orchJobRefs').loadRefs(scoped);
      }
    } catch { /* без образца гейт техники остановит */ }
  }
  if (hooks.generate || process.env.NODE_TEST_CONTEXT) {
    return { reference, hasJobRefs };
  }
  return {
    reference,
    hasJobRefs,
    generate: (payload) => media.liveGenerateFrame({
      ...payload,
      ownerUserId: ctx.ownerUserId,
      idempotencyKey: `${ctx.jobId || 'lead'}:${payload.slot_id}:${args.model || ''}`,
    }),
    critic: (payload) => media.liveCriticFrame(payload),
  };
}

async function storeAcceptedFrames(result, args, ctx) {
  if (process.env.NODE_TEST_CONTEXT) return result;
  const media = require('./mediaAgentService');
  const slots = [];
  for (const row of result.slots || []) {
    if (row.status === 'accepted' && row.url && !Number(row.media_id)) {
      const saved = await media.storeGeneratedFrame({
        url: row.url,
        fileName: `${row.id || 'frame'}.jpg`,
        mimeHint: 'image/jpeg',
        ownerUserId: ctx.ownerUserId,
        authorAddress: `user:${ctx.ownerUserId}`,
        idempotencyKey: `${ctx.jobId || 'lead'}:${row.id}:${args.model || ''}`,
      });
      slots.push({ ...row, media_id: saved?.id || null, url: saved?.url || row.url });
    } else {
      slots.push(row);
    }
  }
  return { ...result, slots };
}

function ownerScope(ctx) {
  const owner = ownerGuard.sessionIdOf(ctx?.ownerUserId);
  return `u${owner || 0}`;
}

function effectKey(toolId, args, ctx) {
  const scope = ownerScope(ctx);
  if (args?.idempotency_key) return `${scope}:${String(args.idempotency_key)}`;
  const basis = JSON.stringify({
    tool: toolId,
    job: ctx.jobId || null,
    name: args?.name || null,
    tableId: args?.table_id || args?.tableId || null,
    pageId: args?.page_id || args?.pageId || null,
    productId: args?.product_id || args?.productId || null,
    columns: args?.columns || null,
    rowHash: args?.rows ? crypto.createHash('sha256').update(JSON.stringify(args.rows)).digest('hex').slice(0, 16) : null,
    apply: args?.apply || false,
    patchHash: args?.patches
      ? crypto.createHash('sha256').update(JSON.stringify(args.patches)).digest('hex').slice(0, 16)
      : null,
    briefHash: args?.brief
      ? crypto.createHash('sha256').update(JSON.stringify({
        kind: args.brief.kind,
        title: args.brief.title,
        excerpt: args.brief.excerpt,
        price: args.brief.store?.price_units,
        token: args.brief.store?.pay_token_address,
      })).digest('hex').slice(0, 16)
      : null,
    crmArgsHash: CRM_TOOLS[toolId] || ARGS_KEYED_TOOLS.has(toolId)
      ? crypto.createHash('sha256').update(JSON.stringify(args || {})).digest('hex').slice(0, 16)
      : null,
  });
  return `${scope}:${ctx.jobId || 'job'}:${toolId}:${crypto.createHash('sha256').update(basis).digest('hex').slice(0, 24)}`;
}

async function remember(key, value) {
  return toolEffects.remember(key, value);
}

async function replay(key) {
  return toolEffects.replay(key);
}

async function execute({
  toolId,
  args = {},
  ctx = {},
  hooks = {},
} = {}) {
  const id = String(toolId || '').trim();
  const brief = ctx.brief || { tools_allow: [id] };
  assertTool(id, {
    agentId: ctx.agentId || 'orchestrator',
    brief,
    args,
  });

  const writes = WRITE_TOOLS.has(id) && !(id === 'tables.enrich' && !args.apply);
  if (writes) {
    if (id === 'card.publish') {
      consent.assertPublishDecision(ctx.decision || '', ctx.rawText || '');
    } else {
      consent.assertExplicitDecision(ctx.decision || '', ctx.rawText || '');
    }
  }

  const key = effectKey(id, args, ctx);
  const cached = await replay(key);
  if (cached && writes) return cached;

  const ownerUserId = ctx.ownerUserId;
  if (id === 'file.parse') {
    const parser = hooks.fileParse || require('./orchFileParse');
    const docs = Array.isArray(ctx.documents) ? ctx.documents : [];
    if (docs.length) {
      const index = Math.max(0, Math.min(docs.length - 1, Number(args.index) || 0));
      return parser.parse({ documents: [docs[index]] });
    }
    return parser.parse(args);
  }
  if (id === 'search_web') {
    const web = hooks.webSearch || require('./orchWebSearch');
    return web.searchWeb({
      query: args.query,
      company_name: args.company_name || args.companyName || args.name || '',
      inn: args.inn || '',
      email: args.email || '',
      skip_cache: args.skip_cache || args.skipCache || false,
    }, hooks);
  }
  if (id === 'fetch_url') {
    const fetcher = hooks.fetchUrl || require('./orchFetchUrl');
    return fetcher.fetchUrl({ url: args.url }, hooks);
  }
  if (id === 'rag.answer') {
    const rag = hooks.ragAnswer || require('./orchRagAnswer');
    return rag.answer({
      query: args.query,
      tableId: args.table_id || args.tableId || null,
      ownerUserId,
    }, hooks);
  }
  if (id === 'tables.list') {
    const tables = hooks.tables || require('./orchTablesTools');
    return tables.listTables({ ownerUserId, query: args.query || '' }, hooks);
  }
  if (id === 'tables.read') {
    const tables = hooks.tables || require('./orchTablesTools');
    const grid = await tables.loadGrid({ tableId: args.table_id || args.tableId, ownerUserId }, hooks);
    const offset = Math.max(0, Number(args.offset) || 0);
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
    return {
      table_id: grid.table_id,
      columns: grid.columns,
      total_rows: grid.rows.length,
      offset,
      rows: grid.rows.slice(offset, offset + limit).map((row) => ({ id: row.id, cells: row.cells })),
    };
  }
  if (id === 'search.pages') {
    const pageSearch = hooks.pageSearch || require('./orchPageSearch');
    return pageSearch.searchPages({
      query: args.query,
      tableId: args.table_id || args.tableId || null,
      ownerUserId,
      fetchHtml: hooks.fetchHtml,
      hooks,
    });
  }
  if (id === 'tables.create') {
    const tables = hooks.tables || require('./orchTablesTools');
    const result = await tables.createTable({
      name: args.name,
      description: args.description,
      ragSource: Boolean(args.rag_source || args.ragSource),
      ownerUserId,
    }, hooks);
    if (ctx.jobId && result.table_id && hooks.attachJob) {
      await hooks.attachJob(ctx.jobId, { table_id: result.table_id });
    } else if (ctx.jobId && result.table_id) {
      try {
        const store = hooks.jobStore || require('./orchJobStore');
        const job = await store.getJob(ctx.jobId);
        if (ownerGuard.isOwnedBy(job, ownerUserId)) {
          job.plan = { ...(job.plan || {}), table_id: result.table_id };
          await store.saveJob(job);
        }
      } catch { /* best-effort */ }
    }
    return remember(key, { tool: id, ...result });
  }
  if (id === 'tables.add_columns') {
    const tables = hooks.tables || require('./orchTablesTools');
    const result = await tables.addColumns({
      tableId: args.table_id || args.tableId,
      columns: args.columns,
      ownerUserId,
    }, hooks);
    return remember(key, { tool: id, ...result });
  }
  if (id === 'tables.add_rows') {
    const tables = hooks.tables || require('./orchTablesTools');
    const result = await tables.addRows({
      tableId: args.table_id || args.tableId,
      columns: args.columns,
      rows: args.rows,
      ownerUserId,
    }, hooks);
    return remember(key, { tool: id, ...result });
  }
  if (id === 'tables.enrich') {
    const enrich = hooks.tableEnrich || require('./orchTableEnrich');
    if (args.apply) {
      const result = await enrich.apply({
        tableId: args.table_id || args.tableId,
        patches: args.patches,
        ownerUserId,
      }, hooks);
      return remember(key, { tool: id, ...result });
    }
    return enrich.propose({
      preview: args.preview,
      tableId: args.table_id || args.tableId,
      message: args.message || '',
      ownerUserId,
    }, hooks);
  }
  if (id === 'listing.create_draft') {
    const drafts = hooks.cardDraft || require('./orchCardDraft');
    const result = await drafts.createListingDraft({
      brief: { ...(args.brief || {}), kind: 'listing' },
      ownerUserId,
      jobId: ctx.jobId,
    }, hooks);
    return remember(key, result);
  }
  if (id === 'store.create_draft') {
    const drafts = hooks.cardDraft || require('./orchCardDraft');
    const result = await drafts.createStoreDraft({
      brief: {
        ...(args.brief || {}),
        kind: 'store',
        store: { ...((args.brief && args.brief.store) || {}), status: 'draft' },
      },
      ownerUserId,
      jobId: ctx.jobId,
    }, hooks);
    return remember(key, result);
  }
  if (id === 'card.plan_media') {
    const media = hooks.cardMedia || require('./orchCardMedia');
    return media.planMedia({
      brief: args.brief,
      text: args.text || '',
      hasReference: Boolean(args.has_reference || args.hasReference),
    });
  }
  if (id === 'card.generate_slot') {
    const media = hooks.cardMedia || require('./orchCardMedia');
    const live = await liveFrameHooks(args, ctx, hooks);
    const reference = live.reference || hooks.reference || null;
    const result = await media.generateSlot({
      brief: args.brief,
      plan: args.plan,
      slotId: args.slot_id || args.slotId,
      // Байты ref или файлы задачи после find_reference; флаг модели без файлов не открывает t2i.
      hasReference: Boolean(reference || live.hasJobRefs || args.has_reference || args.hasReference),
      reference,
      text: args.text || '',
    }, { ...hooks, ...live, model: args.model || hooks.model });
    return remember(key, { tool: id, ...(await storeAcceptedFrames(result, args, ctx)) });
  }
  if (id === 'listing.attach_media' || id === 'store.attach_media') {
    const media = hooks.cardMedia || require('./orchCardMedia');
    const result = await media.attachMedia({
      pageId: args.page_id || args.pageId || null,
      productId: args.product_id || args.productId || null,
      slots: args.slots || [],
      ownerUserId,
    }, hooks);
    return remember(key, { tool: id, ...result });
  }
  if (id === 'card.publish') {
    const pub = hooks.cardPublish || require('./orchCardPublish');
    const result = await pub.publishCard({
      pageId: args.page_id || args.pageId || null,
      productId: args.product_id || args.productId || null,
      ownerUserId,
      canPublishDirectly: Boolean(ctx.canPublishDirectly),
    }, hooks);
    return remember(key, result);
  }
  if (id === 'media.generate') {
    const media = hooks.mediaTools || require('./orchMediaTools');
    const result = await media.generateMedia({
      ownerUserId,
      jobId: ctx.jobId,
      kind: args.kind,
      prompt: args.prompt,
      aspect: args.aspect,
      model: args.model,
      useReference: Boolean(args.use_reference),
      referenceFile: args.reference_file || '',
      idempotencyKey: key,
    }, hooks);
    return remember(key, { tool: id, ...result });
  }
  if (id === 'memory.save') {
    const memory = hooks.memory || require('./orchMemory');
    const note = await memory.addNote({ ownerUserId, text: args.text, source: 'agent' }, hooks);
    return remember(key, { tool: id, note_id: note.id, text: note.text });
  }
  if (id === 'schedule.create') {
    const schedules = hooks.schedules || require('./orchSchedules');
    const row = await schedules.create({ ownerUserId, ...args }, hooks);
    return remember(key, {
      tool: id, schedule_id: row.id, title: row.title, when: row.when, next_run_at: row.next_run_at,
    });
  }
  if (id === 'chats.search') {
    const chats = hooks.chatTools || require('./orchChatTools');
    return chats.search({ ownerUserId, query: args.query, excludeId: ctx.sessionId || null }, hooks);
  }
  if (id === 'chats.read') {
    const chats = hooks.chatTools || require('./orchChatTools');
    return chats.read({ ownerUserId, chatId: args.chat_id, offset: args.offset }, hooks);
  }
  if (id === 'image.find_reference') {
    const media = hooks.mediaTools || require('./orchMediaTools');
    return media.findReference({
      ownerUserId,
      jobId: ctx.jobId,
      query: args.query,
      count: args.count,
    }, hooks);
  }
  if (id === 'listing.batch_start') {
    const media = hooks.mediaTools || require('./orchMediaTools');
    const result = await media.startListingBatch({
      ownerUserId,
      jobId: ctx.jobId,
      documents: Array.isArray(ctx.documents) ? ctx.documents : [],
      csvIndex: args.csv_index,
      targets: args.targets,
      photos: args.photos,
      searchCount: args.search_count,
      video: args.video,
    }, hooks);
    return remember(key, { tool: id, ...result });
  }
  if (EDIT_TOOLS[id]) {
    const edit = hooks.editTools || require('./orchEditTools');
    const result = await EDIT_TOOLS[id](edit, args, ownerUserId, hooks);
    return writes ? remember(key, { tool: id, ...result }) : result;
  }
  if (OS_TOOLS[id]) {
    const os = hooks.osTools || require('./orchOsTools');
    return OS_TOOLS[id](os, args, ownerUserId, hooks);
  }
  if (CRM_TOOLS[id]) {
    const crm = hooks.crm || require('./orchCrmTools');
    const result = await CRM_TOOLS[id](crm, args, ownerUserId, hooks.crmHooks || {});
    // Редактор с edit_contacts видит email/телефон/ИНН (иначе сверка сайта↔почта в Studio тупик).
    // Кошелёк по-прежнему короткий. Остальным ролям — прежняя маскировка каналов.
    let keepChannels = false;
    try {
      const { PERMISSIONS } = require('../shared/permissions');
      const resolver = hooks.accessResolver || require('./accessResolverService');
      const access = await resolver.resolveAccess(ownerUserId);
      keepChannels = Boolean(
        access && resolver.hasActionPermission(access, PERMISSIONS.EDIT_CONTACTS)
      );
    } catch (_) {
      keepChannels = false;
    }
    const safeResult = require('../utils/redactCrmData').redactCrmData(result, { keepChannels });
    return writes ? remember(key, { tool: id, ...safeResult }) : safeResult;
  }
  const error = new Error(`Нет исполнителя для ${id}`);
  error.status = 501;
  error.code = 'TOOL_NOT_IMPLEMENTED';
  throw error;
}

function resetEffects() {
  toolEffects.resetEffects();
}

/** «Было → станет» перед «да»; null — предпросмотра нет. Ошибка расчёта — как ошибка инструмента. */
async function preview({ toolId, args = {}, ctx = {}, hooks = {} } = {}) {
  const edit = hooks.editTools || require('./orchEditTools');
  if (!edit.PREVIEW_TOOLS?.has(toolId)) return null;
  return edit.preview(toolId, args, ctx.ownerUserId, hooks);
}

module.exports = {
  WRITE_TOOLS,
  execute,
  preview,
  effectKey,
  resetEffects,
};
