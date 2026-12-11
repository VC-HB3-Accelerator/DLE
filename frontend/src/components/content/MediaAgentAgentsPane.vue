<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <div class="agents-pane">
    <header class="agents-pane__head">
      <div>
        <h2>{{ t('content.media.agent.agentsTitle') }}</h2>
        <p>{{ t('content.media.agent.agentsLead') }}</p>
      </div>
      <button
        v-if="loaded && !form && agents.length < maxAgents"
        type="button"
        class="agents-pane__add"
        @click="startEdit()"
      >
        + {{ t('content.media.agent.agentsAdd') }}
      </button>
    </header>

    <p v-if="error" class="agents-pane__err">{{ error }}</p>

    <form v-if="form" class="agent-form" @submit.prevent="save">
      <label>
        <span>{{ t('content.media.agent.agentsName') }}</span>
        <input v-model="form.title" type="text" maxlength="80" required>
      </label>
      <label>
        <span>{{ t('content.media.agent.agentsWhat') }}</span>
        <textarea v-model="form.description" rows="2" maxlength="500" required />
        <small>{{ t('content.media.agent.agentsWhatHint') }}</small>
      </label>
      <label>
        <span>{{ t('content.media.agent.agentsPrompt') }}</span>
        <textarea v-model="form.prompt" rows="6" maxlength="8000" />
      </label>
      <fieldset>
        <legend>{{ t('content.media.agent.agentsTools') }}</legend>
        <label v-for="tool in allowedTools" :key="tool" class="agent-form__tool">
          <input v-model="form.tools" type="checkbox" :value="tool">
          {{ toolLabel(tool) }}
        </label>
      </fieldset>
      <label class="agent-form__tool">
        <input v-model="form.enabled" type="checkbox">
        {{ t('content.media.agent.agentsEnabled') }}
      </label>
      <div class="agent-form__actions">
        <button type="submit" class="agents-pane__add" :disabled="saving || !form.tools.length">
          {{ t('common.save') }}
        </button>
        <button type="button" class="agents-pane__ghost" @click="form = null">{{ t('common.cancel') }}</button>
      </div>
    </form>

    <section v-if="loaded">
      <h3>{{ t('content.media.agent.agentsMine') }}</h3>
      <p v-if="!agents.length" class="agents-pane__muted">{{ t('content.media.agent.agentsEmpty') }}</p>
      <article v-for="agent in agents" :key="agent.id" class="agent-card" :class="{ 'is-off': !agent.enabled }">
        <div class="agent-card__body">
          <strong>{{ agent.title }}</strong>
          <span>{{ agent.description }}</span>
          <small>{{ agent.tools.map(toolLabel).join(', ') }}</small>
        </div>
        <div class="agent-card__actions">
          <button type="button" class="agents-pane__ghost" @click="startEdit(agent)">{{ t('common.edit') }}</button>
          <button type="button" class="agents-pane__ghost" @click="remove(agent)">{{ t('common.delete') }}</button>
        </div>
      </article>

      <h3>{{ t('content.media.agent.agentsSystem') }}</h3>
      <article v-for="agent in system" :key="agent.id" class="agent-card agent-card--system">
        <div class="agent-card__body">
          <strong>{{ agent.title }}</strong>
          <span>{{ agent.description }}</span>
        </div>
      </article>
    </section>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { deleteOrchAgent, fetchOrchAgents, saveOrchAgent } from '@/services/mediaAgentService';

const { t } = useI18n();

const agents = ref([]);
const system = ref([]);
const allowedTools = ref([]);
const maxAgents = ref(20);
const loaded = ref(false);
const error = ref('');
const form = ref(null);
const saving = ref(false);

function toolLabel(toolId) {
  const key = `content.media.agent.leadTool.${String(toolId).replace(/\./g, '_')}`;
  const label = t(key);
  return label === key ? toolId : label;
}

function failText(e, fallback) {
  return e.response?.data?.error || e.message || fallback;
}

async function reload() {
  error.value = '';
  try {
    const data = await fetchOrchAgents();
    agents.value = data.agents || [];
    system.value = data.system || [];
    allowedTools.value = data.allowed_tools || [];
    maxAgents.value = data.max_agents || 20;
    loaded.value = true;
  } catch (e) {
    error.value = failText(e, t('content.media.agent.agentsLoadError'));
  }
}

function startEdit(agent = null) {
  form.value = agent
    ? { ...agent, tools: [...agent.tools] }
    : { title: '', description: '', prompt: '', tools: [], enabled: true };
}

async function save() {
  saving.value = true;
  error.value = '';
  try {
    await saveOrchAgent(form.value);
    form.value = null;
    await reload();
  } catch (e) {
    error.value = failText(e, t('content.media.agent.agentsSaveError'));
  } finally {
    saving.value = false;
  }
}

async function remove(agent) {
  if (!window.confirm(t('content.media.agent.agentsDeleteConfirm', { name: agent.title }))) return;
  try {
    await deleteOrchAgent(agent.id);
    await reload();
  } catch (e) {
    error.value = failText(e, t('content.media.agent.agentsSaveError'));
  }
}

onMounted(reload);
</script>

<style scoped>
.agents-pane {
  padding: 28px 36px 48px;
  max-width: 900px;
}

.agents-pane__head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
}

.agents-pane__head h2 {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 700;
  color: #111827;
}

.agents-pane__head p,
.agents-pane__muted {
  margin: 6px 0 0;
  color: #6b7280;
}

.agents-pane h3 {
  margin: 28px 0 8px;
  font-size: 1.05rem;
}

.agents-pane__err {
  color: #b42318;
}

.agents-pane__add,
.agents-pane__ghost {
  border-radius: 999px;
  padding: 8px 16px;
  font: inherit;
  cursor: pointer;
}

.agents-pane__add {
  border: 0;
  background: #111827;
  color: #fff;
}

.agents-pane__add:disabled {
  opacity: 0.5;
  cursor: default;
}

.agents-pane__ghost {
  border: 1px solid #e5e7eb;
  background: #fff;
  color: #111827;
}

.agent-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 20px;
  padding: 18px;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  background: #fff;
}

.agent-form label {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.agent-form input[type='text'],
.agent-form textarea {
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 8px 10px;
  font: inherit;
  resize: vertical;
}

.agent-form small {
  color: #6b7280;
}

.agent-form fieldset {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 10px 14px;
}

.agent-form .agent-form__tool {
  flex-direction: row;
  align-items: center;
  gap: 6px;
}

.agent-form__actions {
  display: flex;
  gap: 10px;
}

.agent-card {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
  padding: 12px 14px;
  border: 1px solid #e9ecef;
  border-radius: 10px;
  background: #fff;
}

.agent-card.is-off {
  opacity: 0.6;
}

.agent-card--system {
  background: #f9fafb;
}

.agent-card__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agent-card__body span,
.agent-card__body small {
  color: #6b7280;
}

.agent-card__actions {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
</style>
