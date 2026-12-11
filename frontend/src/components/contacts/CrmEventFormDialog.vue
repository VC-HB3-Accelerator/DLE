<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->

<template>
  <el-dialog
    :model-value="modelValue"
    :title="dialogTitle"
    width="480px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-form label-position="top" @submit.prevent>
      <el-form-item :label="t('contacts.crmCalendar.contactId')">
        <el-input :model-value="String(contactId || '')" disabled />
      </el-form-item>
      <el-form-item :label="t('contacts.crmCalendar.titleField')">
        <el-input v-model="form.title" maxlength="200" :placeholder="t('contacts.crmCalendar.titlePlaceholder')" />
      </el-form-item>
      <el-form-item :label="t('contacts.crmCalendar.description')">
        <el-input
          v-model="form.description"
          type="textarea"
          :rows="3"
          maxlength="2000"
          :placeholder="t('contacts.crmCalendar.descriptionPlaceholder')"
        />
      </el-form-item>
      <el-form-item :label="t('contacts.crmCalendar.startsAt')">
        <el-date-picker
          v-model="form.starts_at"
          type="datetime"
          :placeholder="t('contacts.crmCalendar.startsAtPlaceholder')"
          style="width: 100%"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button v-if="eventId" type="danger" plain :disabled="busy" @click="remove">
        {{ t('common.delete') }}
      </el-button>
      <el-button :disabled="busy" @click="emit('update:modelValue', false)">{{ t('common.cancel') }}</el-button>
      <el-button type="primary" :loading="busy" @click="save">{{ t('common.save') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElMessage, ElMessageBox } from 'element-plus';
import crmCalendarService from '@/services/crmCalendarService';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  contactId: { type: [Number, String], default: null },
  event: { type: Object, default: null },
});

const emit = defineEmits(['update:modelValue', 'saved', 'deleted']);
const { t } = useI18n();
const saving = ref(false);
const form = reactive({
  title: '',
  description: '',
  starts_at: null,
});

const eventId = computed(() => props.event?.id || null);
const dialogTitle = computed(() => (
  eventId.value ? t('contacts.crmCalendar.editTitle') : t('contacts.crmCalendar.createTitle')
));
const busy = computed(() => saving.value);

watch(
  () => [props.modelValue, props.event],
  () => {
    if (!props.modelValue) return;
    form.title = props.event?.title || '';
    form.description = props.event?.description || '';
    form.starts_at = props.event?.starts_at ? new Date(props.event.starts_at) : null;
  }
);

async function save() {
  const title = String(form.title || '').trim();
  if (!title) {
    ElMessage.warning(t('contacts.crmCalendar.titleRequired'));
    return;
  }
  if (!form.starts_at) {
    ElMessage.warning(t('contacts.crmCalendar.timeRequired'));
    return;
  }
  if (!props.contactId && !eventId.value) {
    ElMessage.warning(t('contacts.crmCalendar.contactRequired'));
    return;
  }
  saving.value = true;
  try {
    const payload = {
      title,
      description: String(form.description || '').trim(),
      starts_at: new Date(form.starts_at).toISOString(),
    };
    if (eventId.value) {
      await crmCalendarService.updateEvent(eventId.value, payload);
      ElMessage.success(t('contacts.crmCalendar.updated'));
    } else {
      await crmCalendarService.createEvent({
        ...payload,
        contact_user_id: Number(props.contactId),
      });
      ElMessage.success(t('contacts.crmCalendar.created'));
    }
    emit('update:modelValue', false);
    emit('saved');
  } catch (error) {
    ElMessage.error(error.response?.data?.error || t('contacts.crmCalendar.saveError'));
  } finally {
    saving.value = false;
  }
}

async function remove() {
  if (!eventId.value) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.crmCalendar.deleteConfirm'),
      t('contacts.crmCalendar.deleteTitle'),
      { type: 'warning' }
    );
  } catch {
    return;
  }
  saving.value = true;
  try {
    await crmCalendarService.deleteEvent(eventId.value);
    ElMessage.success(t('contacts.crmCalendar.deleted'));
    emit('update:modelValue', false);
    emit('deleted');
  } catch (error) {
    ElMessage.error(error.response?.data?.error || t('contacts.crmCalendar.saveError'));
  } finally {
    saving.value = false;
  }
}
</script>
