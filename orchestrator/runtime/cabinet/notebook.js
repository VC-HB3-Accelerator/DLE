'use strict';

/**
 * Тетрадка задачи (срез C).
 * Черновики живут здесь; на приёмке — put в шкаф или discard.
 */

let seq = 0;

function blankState(id, { goal = '', doneCriterion = '', runMode = 'ask' } = {}) {
  return {
    taskId: id,
    protocol_version: 1,
    goal: String(goal || ''),
    doneCriterion: String(doneCriterion || ''),
    runMode: String(runMode || 'ask'),
    done: [],
    failed: [],
    openStep: null,
    userDelta: '',
    /** черновики задачи: ещё не в шкафу */
    drafts: [],
    /** ссылки на принятые листы шкафа */
    pageRefs: [],
    /** черновик значений полей по schema */
    fieldDraft: {},
    status: 'open',
  };
}

function createNotebook(opts = {}) {
  seq += 1;
  const id = opts.taskId || `task-${seq}`;
  const state = opts.state
    ? structuredClone({ ...blankState(id), ...opts.state, taskId: opts.state.taskId || id })
    : blankState(id, opts);

  function snapshot() {
    return structuredClone(state);
  }

  function setGoal(goalText, criterion) {
    state.goal = String(goalText || '');
    if (criterion != null) state.doneCriterion = String(criterion);
    return snapshot();
  }

  function setUserDelta(text) {
    state.userDelta = String(text || '');
    return snapshot();
  }

  function setOpenStep(step) {
    state.openStep = step == null ? null : structuredClone(step);
    return snapshot();
  }

  function markDone(item) {
    state.done.push(structuredClone(item));
    state.openStep = null;
    return snapshot();
  }

  function markFailed({ tool = null, argsFingerprint = null, error } = {}) {
    state.failed.push({
      tool,
      argsFingerprint,
      error: String(error || 'unknown'),
      at: new Date().toISOString(),
    });
    return snapshot();
  }

  function addDraft({ kind, shelfId = null, pageId = null, body }) {
    if (body == null || typeof body !== 'object') {
      const err = new Error('notebook.addDraft: body должен быть объектом');
      err.code = 'NOTEBOOK_BAD_DRAFT';
      throw err;
    }
    const draft = {
      id: `draft-${state.drafts.length + 1}`,
      kind: String(kind || 'page'),
      shelfId,
      pageId,
      body: structuredClone(body),
      createdAt: new Date().toISOString(),
    };
    state.drafts.push(draft);
    return structuredClone(draft);
  }

  function discardDraft(draftId) {
    const before = state.drafts.length;
    state.drafts = state.drafts.filter((d) => d.id !== draftId);
    return before !== state.drafts.length;
  }

  /**
   * Приёмка редактора: черновик → лист шкафа (или отказ).
   * @param {object} cabinet — createCabinet()
   * @param {string} draftId
   * @param {'accept'|'reject'} decision
   * @param {{ shelfId?: string, pageId?: string, kind?: string }} [target]
   */
  function acceptDraft(cabinet, draftId, decision, target = {}) {
    const idx = state.drafts.findIndex((d) => d.id === draftId);
    if (idx < 0) {
      const err = new Error(`notebook.acceptDraft: нет черновика ${draftId}`);
      err.code = 'NOTEBOOK_DRAFT_MISSING';
      throw err;
    }
    const draft = state.drafts[idx];
    if (decision === 'reject') {
      state.drafts.splice(idx, 1);
      return { decision: 'reject', draftId };
    }
    if (decision !== 'accept') {
      const err = new Error('notebook.acceptDraft: decision = accept|reject');
      err.code = 'NOTEBOOK_BAD_DECISION';
      throw err;
    }
    const shelfId = target.shelfId || draft.shelfId;
    const pageId = target.pageId || draft.pageId;
    if (!shelfId || !pageId) {
      const err = new Error('notebook.acceptDraft: нужны shelfId и pageId');
      err.code = 'NOTEBOOK_ACCEPT_TARGET';
      throw err;
    }
    const row = cabinet.put({
      shelfId,
      pageId,
      kind: target.kind || draft.kind || 'schema',
      body: draft.body,
    });
    state.drafts.splice(idx, 1);
    state.pageRefs.push({
      shelfId: row.shelfId,
      pageId: row.pageId,
      version: row.version,
    });
    return { decision: 'accept', draftId, page: row };
  }

  function setFieldDraft(values) {
    state.fieldDraft = { ...state.fieldDraft, ...structuredClone(values || {}) };
    return snapshot();
  }

  function isEmpty(v) {
    return v == null || v === '';
  }

  function missingRequired(schemaPage) {
    const body = schemaPage?.body || {};
    const required = body.required || [];
    const missing = [];
    for (const name of required) {
      if (isEmpty(state.fieldDraft[name])) missing.push(name);
    }
    const kind = state.fieldDraft.card_kind;
    const props = body.properties || {};
    for (const [name, def] of Object.entries(props)) {
      if (def && def.requiredWhen && def.requiredWhen === kind && isEmpty(state.fieldDraft[name])) {
        if (!missing.includes(name)) missing.push(name);
      }
    }
    const anyOf = body.anyOfIdentity;
    if (Array.isArray(anyOf) && anyOf.length) {
      const hit = anyOf.some((name) => !isEmpty(state.fieldDraft[name]));
      if (!hit) missing.push(`anyOf:${anyOf.join('|')}`);
    }
    return missing;
  }

  function checkRegulation({ schemaPage, allowedKinds } = {}) {
    const problems = [];
    if (!state.goal) problems.push('empty_goal');
    if (schemaPage) {
      for (const m of missingRequired(schemaPage)) {
        problems.push(`missing_field:${m}`);
      }
      const kind = state.fieldDraft.card_kind;
      if (kind != null && kind !== '' && Array.isArray(allowedKinds) && !allowedKinds.includes(kind)) {
        problems.push(`bad_card_kind:${kind}`);
      }
    }
    return {
      ok: problems.length === 0,
      problems,
    };
  }

  /**
   * DoD §2.1: разведка дыр → вопросы редактору (не второй system prompt).
   */
  function probeHoles({ schemaPage, allowedKinds } = {}) {
    const check = checkRegulation({ schemaPage, allowedKinds });
    const questions = check.problems.map((p) => {
      if (p === 'empty_goal') return 'Какая цель задачи?';
      if (p.startsWith('missing_field:anyOf:')) {
        return `Нужен хотя бы один идентификатор: ${p.slice('missing_field:anyOf:'.length)}`;
      }
      if (p.startsWith('missing_field:')) {
        return `Заполните поле «${p.slice('missing_field:'.length)}»`;
      }
      if (p.startsWith('bad_card_kind:')) {
        const kinds = Array.isArray(allowedKinds) ? allowedKinds.join('|') : 'listing|store';
        return `card_kind должен быть ${kinds}, сейчас «${p.slice('bad_card_kind:'.length)}»`;
      }
      return p;
    });
    return { ...check, questions };
  }

  /**
   * DoD §2.3: «да» редактора → лист связи контакт↔объект в шкаф (+ kind).
   */
  function acceptObjectLink(cabinet, { schemaPage, allowedKinds, shelfId = 'objects', pageId = null } = {}) {
    const check = checkRegulation({ schemaPage, allowedKinds });
    if (!check.ok) {
      return { ok: false, problems: check.problems, page: null };
    }
    const fd = state.fieldDraft;
    const id = pageId
      || `link-${fd.contact_id}-${fd.card_kind}-${state.pageRefs.length + 1}`;
    const row = cabinet.put({
      shelfId,
      pageId: id,
      kind: 'object_link',
      body: {
        contact_id: fd.contact_id,
        card_kind: fd.card_kind,
        ...structuredClone(fd),
      },
    });
    state.pageRefs.push({
      shelfId: row.shelfId,
      pageId: row.pageId,
      version: row.version,
      kind: 'object_link',
    });
    state.done.push({
      kind: 'object_link',
      shelfId: row.shelfId,
      pageId: row.pageId,
      version: row.version,
      at: new Date().toISOString(),
    });
    state.status = 'done';
    state.openStep = null;
    state.userDelta = '';
    return { ok: true, problems: [], page: row };
  }

  function completeIfOk(check) {
    if (!check?.ok) return snapshot();
    state.status = 'done';
    state.openStep = null;
    return snapshot();
  }

  function buildTurnPacket() {
    return {
      protocol_version: state.protocol_version,
      taskId: state.taskId,
      goal: state.goal,
      doneCriterion: state.doneCriterion,
      done: structuredClone(state.done),
      failed: structuredClone(state.failed),
      openStep: structuredClone(state.openStep),
      userDelta: state.userDelta,
      runMode: state.runMode,
      pageRefs: structuredClone(state.pageRefs),
      drafts: state.drafts.map((d) => ({ id: d.id, kind: d.kind, shelfId: d.shelfId, pageId: d.pageId })),
      fieldDraft: structuredClone(state.fieldDraft),
      status: state.status,
    };
  }

  return {
    snapshot,
    setGoal,
    setUserDelta,
    setOpenStep,
    markDone,
    markFailed,
    addDraft,
    discardDraft,
    acceptDraft,
    setFieldDraft,
    missingRequired,
    checkRegulation,
    probeHoles,
    acceptObjectLink,
    completeIfOk,
    buildTurnPacket,
  };
}

function restoreNotebook(saved) {
  if (!saved || typeof saved !== 'object') {
    const err = new Error('restoreNotebook: нужен snapshot');
    err.code = 'NOTEBOOK_BAD_SNAPSHOT';
    throw err;
  }
  return createNotebook({ taskId: saved.taskId, state: saved });
}

module.exports = { createNotebook, restoreNotebook };
