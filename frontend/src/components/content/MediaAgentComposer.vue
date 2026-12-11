<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <form class="composer" :class="{ 'composer--hero': hero }" @submit.prevent="$emit('send')" @click.stop>
    <div v-if="ownerLabel" class="composer__owner">
      <span>{{ t('content.media.agent.ownerLabel') }}:</span>
      <strong>{{ ownerLabel }}</strong>
      <button
        v-if="canPickOwner"
        type="button"
        class="composer__owner-btn"
        @click="$emit('pick-owner')"
      >
        {{ t('content.media.agent.ownerSearch') }}
      </button>
    </div>
    <div v-if="mentions.length || pendingFiles.length || pendingDrive.length || pendingCsv" class="composer__chips">
      <span v-for="(m, i) in mentions" :key="`m-${m.kind}-${m.id}`" class="chip chip--mention">
        <em>{{ t(`content.media.agent.mentionKind.${m.kind}`) }}</em>
        {{ m.label }}
        <button type="button" :title="t('content.media.agent.mentionRemove')" @click="$emit('remove-mention', i)">×</button>
      </span>
      <span v-for="(f, i) in pendingFiles" :key="`f-${i}`" class="chip">
        {{ f.name }}
        <button type="button" @click="$emit('remove-file', i)">×</button>
      </span>
      <span v-for="(d, i) in pendingDrive" :key="`d-${i}`" class="chip">
        {{ d.name }}
        <button type="button" @click="$emit('remove-drive', i)">×</button>
      </span>
      <span v-if="pendingCsv" class="chip">
        {{ t('content.media.agent.csvAttached', { name: pendingCsv.name }) }}
        <button type="button" @click="$emit('remove-csv')">×</button>
      </span>
    </div>
    <div class="composer__box">
      <textarea
        ref="inputRef"
        :value="modelValue"
        :rows="hero ? 3 : 2"
        :placeholder="t('content.media.agent.placeholder')"
        :title="t('content.media.agent.mentionHint')"
        :disabled="sending"
        @input="onInput"
        @keydown="onKeydown"
        @blur="closeMention"
      />
      <div v-if="mention.open" class="mention-menu" @mousedown.prevent>
        <button
          v-for="(item, i) in mention.items"
          :key="`${item.kind}-${item.id}`"
          type="button"
          class="mention-menu__item"
          :class="{ 'mention-menu__item--active': i === mention.active }"
          @click="pickMention(item)"
        >
          <em>{{ t(`content.media.agent.mentionKind.${item.kind}`) }}</em>
          <span class="mention-menu__label">{{ item.label }}</span>
          <small v-if="item.sub">{{ item.sub }}</small>
        </button>
        <p v-if="!mention.items.length && !mention.loading">{{ t('content.media.agent.mentionEmpty') }}</p>
      </div>
      <div class="composer__bar">
        <button
          type="button"
          class="icon-btn"
          :title="t('content.media.agent.attach')"
          @click="$emit('plus')"
        >
          <UiGlyph name="plus" :size="18" />
        </button>
        <button
          type="button"
          class="icon-btn"
          :title="t('content.media.agent.skills')"
          @click="$emit('skills-menu')"
        >
          <UiGlyph name="settings" :size="16" />
        </button>
        <button
          type="button"
          class="plan-toggle"
          :class="{ 'plan-toggle--on': planMode }"
          :aria-pressed="planMode"
          :title="t('content.media.agent.planModeHint')"
          @click="$emit('toggle-plan')"
        >
          {{ t('content.media.agent.planMode') }}
        </button>
        <select
          class="model-pick"
          :value="leadModel"
          :title="t('content.media.agent.modelPickHint')"
          @change="$emit('pick-model', $event.target.value)"
        >
          <option value="">{{ t('content.media.agent.modelAuto') }}</option>
          <option v-if="leadModel && !modelKnown" :value="leadModel">
            {{ t('content.media.agent.modelGone', { model: leadModel }) }}
          </option>
          <optgroup v-for="group in modelGroups" :key="group.provider" :label="group.title">
            <option v-for="m in group.models" :key="m.id" :value="m.id">{{ m.model }}</option>
          </optgroup>
        </select>
        <span class="composer__grow" />
        <button
          type="submit"
          class="send"
          :disabled="sending || (!modelValue.trim() && !pendingFiles.length && !pendingDrive.length && !pendingCsv)"
        >
          <UiGlyph name="arrow-right" :size="16" />
        </button>
      </div>
    </div>
    <div v-if="plusOpen" class="menu">
      <button type="button" @click="$emit('add-files')">
        <UiGlyph name="paperclip" :size="16" />
        {{ t('content.media.agent.addFiles') }}
      </button>
      <button type="button" @click="$emit('add-csv')">
        <UiGlyph name="file" :size="16" />
        {{ t('content.media.agent.attachCsv') }}
      </button>
      <button type="button" @click="$emit('drive')">
        <UiGlyph name="folder" :size="16" />
        {{ t('content.media.agent.chooseDrive') }}
      </button>
      <button type="button" @click="$emit('open-skills')">
        <UiGlyph name="cube" :size="16" />
        {{ t('content.media.agent.skills') }}
        <UiGlyph name="chevron-right" :size="14" />
      </button>
    </div>
    <div v-if="skillOpen" class="menu menu--skills">
      <button
        v-for="s in installedSkills"
        :key="s.id"
        type="button"
        @click="$emit('use-skill', s)"
      >{{ s.title }}</button>
      <p v-if="!installedSkills.length">{{ t('content.media.agent.noInstalledSkills') }}</p>
      <button type="button" @click="$emit('skills-page')">
        {{ t('content.media.agent.openMarketplace') }}
      </button>
    </div>
  </form>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import UiGlyph from '@/components/UiGlyph.vue';
import { searchMentions } from '@/services/mediaAgentService';

const props = defineProps({
  modelValue: { type: String, default: '' },
  mentions: { type: Array, default: () => [] },
  planMode: Boolean,
  models: { type: Array, default: () => [] },
  leadModel: { type: String, default: '' },
  sending: Boolean,
  pendingFiles: { type: Array, default: () => [] },
  pendingDrive: { type: Array, default: () => [] },
  pendingCsv: { type: Object, default: null },
  ownerLabel: { type: String, default: '' },
  canPickOwner: { type: Boolean, default: false },
  plusOpen: Boolean,
  skillOpen: Boolean,
  installedSkills: { type: Array, default: () => [] },
  hero: Boolean,
  sessionId: { type: String, default: '' },
});

const emit = defineEmits([
  'update:modelValue', 'send', 'plus', 'skills-menu', 'add-files', 'add-csv', 'drive',
  'open-skills', 'use-skill', 'remove-file', 'remove-drive', 'remove-csv',
  'skills-page', 'pick-owner', 'add-mention', 'remove-mention', 'toggle-plan', 'pick-model',
]);

const { t } = useI18n();

const modelGroups = computed(() => {
  const groups = new Map();
  for (const m of props.models) {
    if (!groups.has(m.provider)) groups.set(m.provider, { provider: m.provider, title: m.provider_title || m.provider, models: [] });
    groups.get(m.provider).models.push(m);
  }
  return [...groups.values()];
});
const modelKnown = computed(() => props.models.some((m) => m.id === props.leadModel));

const MENTION_AT = /(^|\s)@([^\s@]{0,40})$/;
const inputRef = ref(null);
const mention = reactive({ open: false, query: '', start: -1, items: [], active: 0, loading: false });
let mentionTimer = null;
let mentionSeq = 0;

function closeMention() {
  clearTimeout(mentionTimer);
  mentionSeq += 1;
  Object.assign(mention, { open: false, query: '', start: -1, items: [], active: 0, loading: false });
}

function loadMentions(query) {
  clearTimeout(mentionTimer);
  const seq = ++mentionSeq;
  mention.loading = true;
  mentionTimer = setTimeout(async () => {
    try {
      const items = await searchMentions(query, props.sessionId);
      if (seq !== mentionSeq) return;
      const taken = new Set(props.mentions.map((m) => `${m.kind}:${m.id}`));
      mention.items = items.filter((item) => !taken.has(`${item.kind}:${item.id}`));
      mention.active = 0;
    } catch {
      if (seq === mentionSeq) mention.items = [];
    } finally {
      if (seq === mentionSeq) mention.loading = false;
    }
  }, 200);
}

function onInput(event) {
  const el = event.target;
  emit('update:modelValue', el.value);
  const before = el.value.slice(0, el.selectionStart);
  const found = before.match(MENTION_AT);
  if (!found) {
    if (mention.open) closeMention();
    return;
  }
  const query = found[2];
  mention.open = true;
  mention.start = before.length - query.length - 1;
  if (query !== mention.query || !mention.items.length) {
    mention.query = query;
    loadMentions(query);
  }
}

function pickMention(item) {
  const el = inputRef.value;
  const text = props.modelValue;
  const end = el ? el.selectionStart : text.length;
  const start = mention.start >= 0 ? mention.start : end;
  const next = `${text.slice(0, start)}${text.slice(end)}`.replace(/ {2,}/g, ' ');
  emit('update:modelValue', next);
  emit('add-mention', { kind: item.kind, id: item.id, label: item.label });
  closeMention();
  if (el) {
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start, start);
    });
  }
}

function onKeydown(event) {
  if (mention.open) {
    const count = mention.items.length;
    if (event.key === 'ArrowDown' && count) {
      event.preventDefault();
      mention.active = (mention.active + 1) % count;
      return;
    }
    if (event.key === 'ArrowUp' && count) {
      event.preventDefault();
      mention.active = (mention.active - 1 + count) % count;
      return;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && count) {
      event.preventDefault();
      pickMention(mention.items[mention.active]);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMention();
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
    event.preventDefault();
    closeMention();
    emit('send');
  }
}

onBeforeUnmount(() => clearTimeout(mentionTimer));
</script>

<style scoped>
.composer {
  width: min(720px, calc(100% - 32px));
  margin: 0 auto 20px;
  position: relative;
}

.composer--hero {
  width: min(680px, calc(100% - 32px));
}

.composer__owner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin-bottom: 8px;
  font-size: 0.8rem;
  color: #4b5563;
}

.composer__owner-btn {
  border: 1px solid #e5e7eb;
  background: #fff;
  border-radius: 999px;
  padding: 2px 8px;
  cursor: pointer;
  font: inherit;
  font-size: 0.75rem;
}

.composer__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #f3f4f6;
  border-radius: 999px;
  padding: 4px 8px;
  font-size: 0.8rem;
}

.chip button {
  border: 0;
  background: none;
  cursor: pointer;
}

.chip--mention {
  background: #eef2ff;
  color: #3730a3;
}

.chip--mention em,
.mention-menu__item em {
  font-style: normal;
  font-size: 0.7rem;
  font-weight: 600;
  text-transform: uppercase;
  opacity: 0.7;
}

.mention-menu {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: calc(100% - 8px);
  max-height: 280px;
  overflow-y: auto;
  background: #fff;
  border-radius: 14px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.12);
  padding: 6px;
  z-index: 9;
}

.mention-menu__item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  width: 100%;
  border: 0;
  background: none;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  text-align: left;
  font: inherit;
}

.mention-menu__item--active,
.mention-menu__item:hover {
  background: #f3f4f6;
}

.mention-menu__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mention-menu__item small {
  color: #9ca3af;
  white-space: nowrap;
}

.mention-menu p {
  margin: 8px 10px;
  color: #9ca3af;
  font-size: 0.85rem;
}

.composer__box {
  border: 1px solid #ececec;
  border-radius: 24px;
  padding: 14px 14px 10px;
  background: #fff;
  box-shadow: 0 10px 40px rgba(17, 24, 39, 0.06);
}

.composer__box textarea {
  width: 100%;
  border: 0;
  resize: none;
  outline: none;
  font: inherit;
  min-height: 52px;
  box-sizing: border-box;
}

.composer__bar {
  display: flex;
  align-items: center;
  gap: 4px;
}

.composer__grow {
  flex: 1;
}

.plan-toggle {
  border: 1px solid #e5e7eb;
  background: #fff;
  border-radius: 999px;
  padding: 4px 10px;
  font: inherit;
  font-size: 0.78rem;
  color: #4b5563;
  cursor: pointer;
}

.model-pick {
  max-width: 160px;
  border: 1px solid #e5e7eb;
  background: #fff;
  border-radius: 999px;
  padding: 4px 8px;
  margin-left: 4px;
  font: inherit;
  font-size: 0.78rem;
  color: #4b5563;
  cursor: pointer;
}

.plan-toggle--on {
  background: #eef2ff;
  border-color: #c7d2fe;
  color: #3730a3;
  font-weight: 600;
}

.pro-mini {
  font-size: 0.7rem;
  font-weight: 700;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 1px 6px;
  color: #6b7280;
  margin-right: 4px;
}

.icon-btn,
.send {
  border: 0;
  background: #f3f4f6;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #374151;
}

.send {
  transform: rotate(-90deg);
}

.send:disabled,
.icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.menu {
  position: absolute;
  left: 12px;
  bottom: 58px;
  background: #fff;
  border-radius: 14px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.12);
  padding: 8px;
  min-width: 220px;
  z-index: 8;
}

.menu button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  border: 0;
  background: none;
  padding: 10px;
  border-radius: 10px;
  cursor: pointer;
  text-align: left;
  font: inherit;
}

.menu button:hover {
  background: #f3f4f6;
}

.menu p {
  margin: 8px 10px;
  color: #9ca3af;
  font-size: 0.85rem;
}
</style>
