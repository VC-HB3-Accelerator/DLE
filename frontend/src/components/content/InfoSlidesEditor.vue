<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Слайды карточки информационного раздела («О компании»), как в редакторе презентаций:
  сверху лента миниатюр (выбор, перетаскивание, добавление), под ней — редактор выбранного слайда:
  текст в TipTap или загруженная картинка. v-model — settings.info_slides.
-->
<template>
  <div class="info-slides">
    <p class="info-slides__hint">{{ t('blog.about.editor.hint', { max: MAX_SLIDES }) }}</p>

    <div
      class="info-slides__strip"
      role="listbox"
      :aria-label="t('blog.about.editor.sectionTitle')"
    >
      <button
        v-for="(item, idx) in items"
        :key="item.id"
        type="button"
        role="option"
        class="info-slides__thumb"
        :class="{
          'info-slides__thumb--active': idx === selected,
          'info-slides__thumb--drop': idx === dropIdx && dragIdx !== idx,
        }"
        :aria-selected="idx === selected"
        :title="t('blog.about.editor.slideTitle', { n: idx + 1 })"
        :draggable="!disabled"
        @click="selected = idx"
        @dragstart="onDragStart(idx, $event)"
        @dragover.prevent="dropIdx = idx"
        @dragleave="dropIdx = dropIdx === idx ? -1 : dropIdx"
        @drop.prevent="onDrop(idx)"
        @dragend="dragIdx = dropIdx = -1"
      >
        <img
          v-if="item.slide.type === 'image'"
          :src="item.slide.url"
          alt=""
          class="info-slides__thumb-img"
          draggable="false"
        />
        <span v-else class="info-slides__thumb-text">
          {{ excerpt(item.slide.html) || t('blog.about.editor.emptyText') }}
        </span>
        <span class="info-slides__thumb-num">{{ idx + 1 }}</span>
      </button>

      <div v-if="items.length < MAX_SLIDES" class="info-slides__add">
        <button type="button" class="info-slides__add-btn" :disabled="disabled" @click="addText">
          <UiGlyph name="plus" />
          {{ t('blog.about.editor.addText') }}
        </button>
        <button
          type="button"
          class="info-slides__add-btn"
          :disabled="disabled || uploading"
          @click="pickImage(-1)"
        >
          <UiGlyph name="plus" />
          {{ uploading ? t('blog.about.editor.uploading') : t('blog.about.editor.addImage') }}
        </button>
      </div>
    </div>
    <p v-if="items.length > 1" class="info-slides__hint">{{ t('blog.about.editor.dragHint') }}</p>

    <p v-if="error" class="info-slides__error">{{ error }}</p>

    <section v-if="current" class="info-slides__editor">
      <div class="info-slides__head">
        <span class="info-slides__title">
          {{ t('blog.about.editor.slideOf', { n: selected + 1, total: items.length }) }} ·
          {{
            current.slide.type === 'image'
              ? t('blog.about.editor.typeImage')
              : t('blog.about.editor.typeText')
          }}
        </span>
        <div class="info-slides__tools">
          <button
            type="button"
            class="info-slides__tool"
            :title="t('blog.about.editor.moveUp')"
            :aria-label="t('blog.about.editor.moveUp')"
            :disabled="disabled || selected === 0"
            @click="move(selected, selected - 1)"
          >
            <UiGlyph name="arrow-left" />
          </button>
          <button
            type="button"
            class="info-slides__tool"
            :title="t('blog.about.editor.moveDown')"
            :aria-label="t('blog.about.editor.moveDown')"
            :disabled="disabled || selected === items.length - 1"
            @click="move(selected, selected + 1)"
          >
            <UiGlyph name="arrow-right" />
          </button>
          <button
            type="button"
            class="info-slides__tool info-slides__tool--danger"
            :title="t('blog.about.editor.remove')"
            :aria-label="t('blog.about.editor.remove')"
            :disabled="disabled"
            @click="remove(selected)"
          >
            <UiGlyph name="trash" />
          </button>
        </div>
      </div>

      <p v-if="selected === 0 && current.slide.type === 'text'" class="info-slides__hint">
        {{ t('blog.about.editor.firstSlideHint') }}
      </p>

      <RichTextEditor
        v-if="current.slide.type === 'text'"
        :key="current.id"
        :model-value="current.slide.html"
        :placeholder="t('blog.about.editor.textPlaceholder')"
        @update:model-value="patch(selected, { html: $event })"
      />

      <div v-else class="info-slides__image">
        <img :src="current.slide.url" :alt="current.slide.alt || ''" class="info-slides__preview" />
        <div class="info-slides__image-fields">
          <input
            type="text"
            class="info-slides__input"
            maxlength="200"
            :value="current.slide.alt"
            :placeholder="t('blog.about.editor.altPlaceholder')"
            :disabled="disabled"
            @input="patch(selected, { alt: $event.target.value })"
          />
          <button
            type="button"
            class="btn btn-outline"
            :disabled="disabled || uploading"
            @click="pickImage(selected)"
          >
            {{ t('blog.about.editor.replaceImage') }}
          </button>
        </div>
      </div>
    </section>
    <p v-else class="info-slides__empty">{{ t('blog.about.editor.empty') }}</p>

    <input
      ref="fileInput"
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif"
      class="info-slides__file"
      @change="onFile"
    />
  </div>
</template>

<script setup>
  import { computed, ref, watch } from 'vue';
  import { useI18n } from 'vue-i18n';
  import RichTextEditor from '@/components/editor/RichTextEditor.vue';
  import UiGlyph from '@/components/UiGlyph.vue';
  import { uploadContentMedia } from '@/composables/useChunkedMediaUpload';

  /** Как LIMITS.slides в backend/services/infoSlidesService.js */
  const MAX_SLIDES = 20;
  const EXCERPT_LENGTH = 90;

  const props = defineProps({
    /** [{ type: 'text', html } | { type: 'image', url, alt }] */
    modelValue: { type: Array, default: () => [] },
    disabled: { type: Boolean, default: false },
  });

  const emit = defineEmits(['update:modelValue']);

  const { t } = useI18n();
  const fileInput = ref(null);
  const uploading = ref(false);
  const error = ref('');
  /** Слайды с локальным id: ключ не меняется при перестановке и вводе текста */
  const items = ref([]);
  const selected = ref(0);
  const dragIdx = ref(-1);
  const dropIdx = ref(-1);
  let nextId = 0;
  let lastEmitted = null;
  let replaceIdx = -1;

  const current = computed(() => items.value[selected.value] || null);

  watch(
    () => props.modelValue,
    (value) => {
      if (value === lastEmitted) return;
      items.value = (Array.isArray(value) ? value : []).map((slide) => ({ id: ++nextId, slide }));
      selected.value = 0;
    },
    { immediate: true }
  );

  function excerpt(html) {
    const text = String(html || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}…` : text;
  }

  function commit(next) {
    items.value = next;
    lastEmitted = next.map((item) => item.slide);
    emit('update:modelValue', lastEmitted);
  }

  function patch(idx, fields) {
    commit(
      items.value.map((item, i) =>
        i === idx ? { ...item, slide: { ...item.slide, ...fields } } : item
      )
    );
  }

  /** Новый слайд — сразу после выбранного, как в презентациях */
  function insert(slide) {
    const at = items.value.length ? selected.value + 1 : 0;
    const next = [...items.value];
    next.splice(at, 0, { id: ++nextId, slide });
    commit(next);
    selected.value = at;
  }

  function move(from, to) {
    if (from === to || to < 0 || to >= items.value.length) return;
    const next = [...items.value];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    commit(next);
    selected.value = to;
  }

  function remove(idx) {
    if (!window.confirm(t('blog.about.editor.removeConfirm', { n: idx + 1 }))) return;
    commit(items.value.filter((_, i) => i !== idx));
    selected.value = Math.max(0, Math.min(selected.value, items.value.length - 1));
  }

  function onDragStart(idx, e) {
    dragIdx.value = idx;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(idx));
  }

  function onDrop(idx) {
    const from = dragIdx.value;
    dragIdx.value = -1;
    dropIdx.value = -1;
    if (from >= 0) move(from, idx);
  }

  function addText() {
    insert({ type: 'text', html: '' });
  }

  function pickImage(idx) {
    replaceIdx = idx;
    error.value = '';
    fileInput.value?.click();
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    uploading.value = true;
    error.value = '';
    try {
      const data = await uploadContentMedia(file);
      if (!data?.url) throw new Error('upload');
      if (replaceIdx >= 0 && items.value[replaceIdx]?.slide.type === 'image') {
        patch(replaceIdx, { url: data.url });
      } else {
        insert({ type: 'image', url: data.url, alt: '' });
      }
    } catch (err) {
      error.value =
        err?.code === 'MEDIA_TOO_LARGE'
          ? t('blog.about.editor.tooLarge')
          : t('blog.about.editor.uploadError');
    } finally {
      uploading.value = false;
    }
  }
</script>

<style scoped>
  .info-slides {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* Лента миниатюр: тёмные кадры 4:3, как слайды карточки */
  .info-slides__strip {
    display: flex;
    gap: 10px;
    padding: 4px 2px 8px;
    overflow-x: auto;
  }

  .info-slides__thumb {
    position: relative;
    flex: 0 0 132px;
    aspect-ratio: 4 / 3;
    padding: 0;
    overflow: hidden;
    border: 2px solid transparent;
    border-radius: var(--radius-md, 6px);
    background: linear-gradient(135deg, #1f2937 0%, #111827 100%);
    color: rgba(255, 255, 255, 0.88);
    text-align: left;
    cursor: pointer;
  }

  .info-slides__thumb--active {
    border-color: var(--color-primary, #2563eb);
  }

  .info-slides__thumb--drop {
    border-style: dashed;
    border-color: var(--color-primary, #2563eb);
  }

  .info-slides__thumb-text {
    display: -webkit-box;
    padding: 8px 8px 0;
    overflow: hidden;
    font-size: 10px;
    line-height: 1.35;
    -webkit-line-clamp: 5;
    -webkit-box-orient: vertical;
  }

  .info-slides__thumb-img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #111;
  }

  .info-slides__thumb-num {
    position: absolute;
    right: 4px;
    bottom: 4px;
    min-width: 18px;
    padding: 1px 5px;
    border-radius: 9px;
    background: rgba(0, 0, 0, 0.6);
    font-size: 11px;
    font-weight: 600;
    line-height: 16px;
    text-align: center;
    color: #fff;
  }

  .info-slides__add {
    display: flex;
    flex: 0 0 132px;
    flex-direction: column;
    gap: 6px;
  }

  .info-slides__add-btn {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 4px 6px;
    border: 1px dashed var(--color-border, #e5e7eb);
    border-radius: var(--radius-md, 6px);
    background: var(--color-white, #fff);
    font-size: 12px;
    color: inherit;
    cursor: pointer;
  }

  .info-slides__add-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .info-slides__editor {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border: 1px solid var(--color-border, #e5e7eb);
    border-radius: var(--radius-lg, 8px);
    background: var(--color-white, #fff);
  }

  .info-slides__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .info-slides__title {
    font-weight: 600;
  }

  .info-slides__tools {
    display: flex;
    gap: 4px;
  }

  .info-slides__tool {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--color-border, #e5e7eb);
    border-radius: var(--radius-md, 6px);
    background: var(--color-white, #fff);
    color: inherit;
    cursor: pointer;
  }

  .info-slides__tool:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .info-slides__tool--danger {
    color: var(--color-danger, #dc2626);
  }

  .info-slides__hint,
  .info-slides__empty {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.4;
    color: var(--color-grey-dark, #606266);
  }

  .info-slides__error {
    margin: 0;
    font-size: 0.85rem;
    color: var(--color-danger, #dc2626);
  }

  .info-slides__image {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: flex-start;
  }

  .info-slides__preview {
    width: 320px;
    max-width: 100%;
    aspect-ratio: 4 / 3;
    object-fit: contain;
    border-radius: var(--radius-md, 6px);
    background: #111;
  }

  .info-slides__image-fields {
    display: flex;
    flex: 1 1 220px;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }

  .info-slides__input {
    width: 100%;
    padding: 8px 10px;
    box-sizing: border-box;
    border: 1px solid var(--color-border, #e5e7eb);
    border-radius: var(--radius-md, 6px);
    font: inherit;
  }

  .info-slides__file {
    display: none;
  }
</style>
