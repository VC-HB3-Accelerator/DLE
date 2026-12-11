<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <div class="memory-pane">
    <header class="memory-pane__head">
      <h2>{{ t('content.media.agent.memoryTitle') }}</h2>
      <p>{{ t('content.media.agent.memoryLead') }}</p>
    </header>

    <p v-if="error" class="memory-pane__err">{{ error }}</p>

    <form class="memory-form" @submit.prevent="add">
      <textarea
        v-model="draft"
        rows="2"
        maxlength="500"
        :placeholder="t('content.media.agent.memoryPlaceholder')"
      />
      <button type="submit" class="memory-pane__add" :disabled="saving || !draft.trim()">
        {{ t('content.media.agent.memoryAdd') }}
      </button>
    </form>

    <p v-if="loaded && !notes.length" class="memory-pane__muted">{{ t('content.media.agent.memoryEmpty') }}</p>
    <article v-for="note in notes" :key="note.id" class="memory-note">
      <div class="memory-note__body">
        <span>{{ note.text }}</span>
        <small>{{ note.source === 'agent' ? t('content.media.agent.memoryByAgent') : t('content.media.agent.memoryByYou') }}</small>
      </div>
      <button type="button" class="memory-pane__ghost" @click="remove(note)">{{ t('common.delete') }}</button>
    </article>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { addMemoryNote, deleteMemoryNote, fetchMemoryNotes } from '@/services/mediaAgentService';

const { t } = useI18n();

const notes = ref([]);
const loaded = ref(false);
const error = ref('');
const draft = ref('');
const saving = ref(false);

function failText(e) {
  return e.response?.data?.error || e.message || t('content.media.agent.memoryError');
}

async function reload() {
  error.value = '';
  try {
    notes.value = (await fetchMemoryNotes()).notes || [];
    loaded.value = true;
  } catch (e) {
    error.value = failText(e);
  }
}

async function add() {
  saving.value = true;
  error.value = '';
  try {
    await addMemoryNote(draft.value.trim());
    draft.value = '';
    await reload();
  } catch (e) {
    error.value = failText(e);
  } finally {
    saving.value = false;
  }
}

async function remove(note) {
  try {
    await deleteMemoryNote(note.id);
    await reload();
  } catch (e) {
    error.value = failText(e);
  }
}

onMounted(reload);
</script>

<style scoped>
.memory-pane {
  padding: 28px 36px 48px;
  max-width: 900px;
}

.memory-pane__head h2 {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 700;
  color: #111827;
}

.memory-pane__head p,
.memory-pane__muted {
  margin: 6px 0 0;
  color: #6b7280;
}

.memory-pane__err {
  color: #b42318;
}

.memory-form {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  margin: 20px 0 12px;
}

.memory-form textarea {
  flex: 1;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 8px 10px;
  font: inherit;
  resize: vertical;
}

.memory-pane__add,
.memory-pane__ghost {
  border-radius: 999px;
  padding: 8px 16px;
  font: inherit;
  cursor: pointer;
}

.memory-pane__add {
  border: 0;
  background: #111827;
  color: #fff;
}

.memory-pane__add:disabled {
  opacity: 0.5;
  cursor: default;
}

.memory-pane__ghost {
  border: 1px solid #e5e7eb;
  background: #fff;
  color: #111827;
}

.memory-note {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
  padding: 12px 14px;
  border: 1px solid #e9ecef;
  border-radius: 10px;
  background: #fff;
}

.memory-note__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.memory-note__body small {
  color: #6b7280;
}
</style>
