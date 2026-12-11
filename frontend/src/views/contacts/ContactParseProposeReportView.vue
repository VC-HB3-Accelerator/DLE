<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Отчёт contact_parse_proposals: Accept / Reject (этап C).
  На контакт — две строки: сверху карточка сейчас, снизу находки парсера.
  Колонки как в списке контактов (id, имя, email, теги, комментарий, ссылка).
-->
<template>
  <BaseLayout>
    <AdminPageShell
      :title="t('contacts.parser.report.title')"
      :show-close="true"
      fallback="/settings/ai/site-parser"
      variant="panel"
    >
      <p class="report-lead">{{ t('contacts.parser.report.description') }}</p>

      <div class="report-toolbar">
        <el-form :inline="true" class="report-filters" @submit.prevent>
          <el-form-item :label="t('contacts.parser.report.filterStatus')">
            <el-select v-model="filters.status" style="width: 140px" @change="reload">
              <el-option value="pending" :label="t('contacts.parser.report.statusPending')" />
              <el-option value="accepted" :label="t('contacts.parser.report.statusAccepted')" />
              <el-option value="rejected" :label="t('contacts.parser.report.statusRejected')" />
              <el-option value="stale" :label="t('contacts.parser.report.statusStale')" />
              <el-option value="all" :label="t('contacts.parser.report.statusAll')" />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('contacts.parser.report.filterField')">
            <el-select v-model="filters.field" clearable style="width: 140px" @change="reload">
              <el-option value="website" :label="t('contacts.parser.report.fieldWebsite')" />
              <el-option value="email" :label="t('contacts.parser.report.fieldEmail')" />
              <el-option value="phone" :label="t('contacts.parser.report.fieldPhone')" />
              <el-option value="comment" :label="t('contacts.parser.report.fieldComment')" />
              <el-option value="identity" :label="t('contacts.parser.report.fieldIdentity')" />
              <el-option value="inn" :label="t('contacts.parser.report.fieldInn')" />
              <el-option value="tag" :label="t('contacts.parser.report.fieldTag')" />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('contacts.parser.report.filterVerdict')">
            <el-select v-model="filters.verdict" clearable style="width: 200px" @change="reload">
              <el-option value="propose_website" :label="t('contacts.parser.report.verdictWebsite')" />
              <el-option value="propose_email" :label="t('contacts.parser.report.verdictEmail')" />
              <el-option value="propose_phone" :label="t('contacts.parser.report.verdictPhone')" />
              <el-option value="propose_comment" :label="t('contacts.parser.report.verdictComment')" />
              <el-option value="propose_site_tag" :label="t('contacts.parser.report.verdictSiteTag')" />
              <el-option value="propose_email_tag" :label="t('contacts.parser.report.verdictEmailTag')" />
              <el-option value="review_identity" :label="t('contacts.parser.report.verdictIdentity')" />
              <el-option value="email_unreachable" :label="t('contacts.parser.report.verdictEmailDead')" />
              <el-option value="propose_remove_email" :label="t('contacts.parser.report.verdictRemoveEmail')" />
              <el-option value="propose_remove_phone" :label="t('contacts.parser.report.verdictRemovePhone')" />
              <el-option value="propose_remove_website" :label="t('contacts.parser.report.verdictRemoveWebsite')" />
            </el-select>
          </el-form-item>
          <el-form-item :label="t('contacts.parser.report.filterSource')">
            <el-input
              v-model="filters.source"
              clearable
              style="width: 140px"
              :placeholder="t('contacts.parser.report.sourcePlaceholder')"
              @change="reload"
            />
          </el-form-item>
          <el-form-item :label="t('contacts.parser.report.filterRun')">
            <el-input-number
              v-model="filters.runId"
              :min="1"
              controls-position="right"
              @change="reload"
            />
          </el-form-item>
          <el-form-item :label="t('contacts.parser.report.filterUser')">
            <el-input-number
              v-model="filters.userId"
              :min="1"
              controls-position="right"
              @change="reload"
            />
          </el-form-item>
          <el-form-item>
            <el-button :loading="loading" @click="reload">{{ t('common.refresh') }}</el-button>
          </el-form-item>
          <el-form-item v-if="filters.runId">
            <el-button
              type="warning"
              plain
              :loading="stoppingRun"
              @click="stopFilteredRun"
            >
              {{ t('contacts.parser.stopJob') }}
            </el-button>
            <el-button
              type="danger"
              plain
              :loading="deletingRun"
              @click="deleteFilteredRun"
            >
              {{ t('contacts.parser.deleteRun') }}
            </el-button>
          </el-form-item>
        </el-form>
      </div>

      <div class="report-actions">
        <el-checkbox
          :model-value="selectAllPage"
          :indeterminate="pageIndeterminate"
          @change="togglePage"
        >
          {{ t('contacts.parser.report.selectPage') }}
        </el-checkbox>
        <el-button
          type="primary"
          :disabled="!selectedIds.length || deciding"
          :loading="deciding"
          @click="acceptSelected"
        >
          {{ t('contacts.parser.report.acceptSelected', { count: selectedIds.length }) }}
        </el-button>
        <el-button
          :disabled="!selectedIds.length || deciding"
          :loading="deciding"
          @click="rejectSelected"
        >
          {{ t('contacts.parser.report.rejectSelected', { count: selectedIds.length }) }}
        </el-button>
        <el-button
          type="success"
          plain
          :disabled="!total || deciding || filters.status !== 'pending'"
          :loading="deciding"
          @click="acceptAllMatching"
        >
          {{ t('contacts.parser.report.acceptAllFilter', { count: total }) }}
        </el-button>
        <el-button
          plain
          :disabled="!total || deciding || filters.status !== 'pending'"
          :loading="deciding"
          @click="rejectAllMatching"
        >
          {{ t('contacts.parser.report.rejectAllFilter', { count: total }) }}
        </el-button>
        <el-checkbox v-model="forceIdentity" class="force-identity">
          {{ t('contacts.parser.report.forceIdentity') }}
        </el-checkbox>
      </div>

      <p v-if="!contactGroups.length && !loading" class="report-empty">
        {{ t('contacts.parser.report.empty') }}
      </p>

      <div v-loading="loading" class="report-table-wrap">
        <table v-if="contactGroups.length" class="report-table">
          <thead>
            <tr>
              <th class="col-check"></th>
              <th class="col-kind"></th>
              <th class="col-id">{{ t('contacts.id') }}</th>
              <th class="col-name">{{ t('contacts.name') }}</th>
              <th class="col-inn">{{ t('contacts.inn') }}</th>
              <th class="col-email">{{ t('contacts.email') }}</th>
              <th class="col-phone">{{ t('contacts.phone') }}</th>
              <th class="col-tags">{{ t('contacts.tags') }}</th>
              <th class="col-comment">{{ t('contacts.comment') }}</th>
              <th class="col-link">{{ t('contacts.link') }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="group in contactGroups" :key="group.userId">
              <tr class="row-current" :class="{ 'group-start': true }">
                <td class="col-check"></td>
                <td class="col-kind">
                  <span class="kind-badge kind-current">{{ t('contacts.parser.report.rowCurrent') }}</span>
                </td>
                <td class="col-id">
                  <router-link
                    class="contact-link"
                    :to="{ name: 'contact-profile', params: { id: group.userId } }"
                  >
                    #{{ group.userId }}
                  </router-link>
                </td>
                <td class="col-name">{{ group.current.name || '—' }}</td>
                <td class="col-inn">
                  <template v-if="group.current.inns.length">
                    <div v-for="inn in group.current.inns" :key="'c-inn-' + inn" class="inn-value">
                      {{ inn }}
                    </div>
                  </template>
                  <span v-else>—</span>
                </td>
                <td class="col-email">{{ group.current.email || '—' }}</td>
                <td class="col-phone">{{ group.current.phone || '—' }}</td>
                <td class="col-tags">
                  <template v-if="group.current.tags.length">
                    <span
                      v-for="tg in group.current.tags"
                      :key="'c-' + tg"
                      class="tag-chip"
                    >{{ tg }}</span>
                  </template>
                  <span v-else>—</span>
                </td>
                <td class="col-comment">{{ group.current.comment || '—' }}</td>
                <td class="col-link">
                  <a
                    v-if="group.current.link"
                    class="contact-link"
                    :href="group.current.link"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ hostOf(group.current.link) }}</a>
                  <span v-else>—</span>
                </td>
              </tr>
              <tr
                class="row-found"
                :class="{
                  'is-disabled': !group.selectableIds.length,
                  'is-site-down': group.siteDown,
                  'is-email-dead': group.hasEmailDead,
                  'group-end': true,
                }"
              >
                <td class="col-check">
                  <el-checkbox
                    :model-value="groupAllSelected(group)"
                    :indeterminate="groupIndeterminate(group)"
                    :disabled="!group.selectableIds.length"
                    @change="(v) => toggleGroup(group, v)"
                  />
                </td>
                <td class="col-kind">
                  <span class="kind-badge kind-found">{{ t('contacts.parser.report.rowFound') }}</span>
                  <div v-if="group.runLabel" class="meta-hint">{{ group.runLabel }}</div>
                </td>
                <td class="col-id">
                  <span class="meta-status">{{ group.statusSummary }}</span>
                </td>
                <td class="col-name" :class="{ 'is-changed': group.found.nameChanged }">
                  <template v-if="group.found.name || group.found.identityProposal">
                    <div
                      v-if="group.found.identityProposal"
                      class="found-line"
                      :class="{
                        'is-pending': group.found.identityProposal.status === 'pending'
                          && canAcceptRow(group.found.identityProposal),
                      }"
                    >
                      <el-checkbox
                        v-if="group.found.identityProposal.status === 'pending' && canAcceptRow(group.found.identityProposal)"
                        :model-value="selectedSet.has(group.found.identityProposal.id)"
                        @change="(v) => toggleRow(group.found.identityProposal.id, v)"
                      />
                      <span>{{ group.found.name || '—' }}</span>
                    </div>
                    <template v-else>{{ group.found.name }}</template>
                    <div v-if="group.found.identityHint" class="cell-hint warn">
                      {{ group.found.identityHint }}
                    </div>
                  </template>
                  <span v-else class="dim">—</span>
                </td>
                <td
                  class="col-inn"
                  :class="{
                    'is-inn-ok': group.found.innOk,
                    'is-inn-bad': group.found.innBad,
                  }"
                >
                  <template
                    v-if="group.found.innHint
                      || group.found.innSignalLabel
                      || group.found.innTrustHint"
                  >
                    <div
                      v-if="group.found.innSignalLabel"
                      class="cell-hint"
                      :class="{ warn: group.found.innBad, ok: group.found.innOk }"
                    >
                      {{ group.found.innSignalLabel }}
                    </div>
                    <div v-if="group.found.innHint" class="cell-hint">{{ group.found.innHint }}</div>
                    <div v-if="group.found.innTrustHint" class="cell-hint">{{ group.found.innTrustHint }}</div>
                  </template>
                  <span v-else class="dim">—</span>
                </td>
                <td class="col-email" :class="{ 'is-changed': group.found.emails.length }">
                  <div
                    v-for="em in group.found.emails"
                    :key="em.id"
                    class="found-line"
                    :class="{
                      'is-dead': em.verdict === 'email_unreachable' || em.verdict === 'propose_remove_email',
                      'is-pending': em.status === 'pending' && canAcceptRow(em),
                    }"
                  >
                    <el-checkbox
                      v-if="em.status === 'pending' && canAcceptRow(em)"
                      :model-value="selectedSet.has(em.id)"
                      @change="(v) => toggleRow(em.id, v)"
                    />
                    <span :class="{ 'is-remove': em.verdict === 'propose_remove_email' }">{{ em.value }}</span>
                    <span v-if="em.conflictOwnerId" class="cell-hint warn">
                      {{ t('contacts.parser.report.matchesContact', { id: em.conflictOwnerId }) }}
                    </span>
                    <span v-if="em.verdict === 'propose_remove_email'" class="cell-hint warn">
                      {{ verdictLabel(em.verdict) }}<template v-if="reasonLabel(em.reason)"> · {{ reasonLabel(em.reason) }}</template><template v-if="em.status !== 'pending'"> · {{ statusLabel(em.status) }}</template>
                    </span>
                    <span v-else-if="em.verdict === 'email_unreachable'" class="cell-hint warn">
                      {{ verdictLabel(em.verdict) }}
                    </span>
                    <span v-else-if="em.status !== 'pending'" class="cell-hint">
                      {{ statusLabel(em.status) }}
                    </span>
                  </div>
                  <span v-if="!group.found.emails.length" class="dim">—</span>
                </td>
                <td class="col-phone" :class="{ 'is-changed': group.found.phones.length }">
                  <div
                    v-for="ph in group.found.phones"
                    :key="ph.id"
                    class="found-line"
                    :class="{
                      'is-pending': ph.status === 'pending' && canAcceptRow(ph),
                    }"
                  >
                    <el-checkbox
                      v-if="ph.status === 'pending' && canAcceptRow(ph)"
                      :model-value="selectedSet.has(ph.id)"
                      @change="(v) => toggleRow(ph.id, v)"
                    />
                    <span :class="{ 'is-remove': ph.verdict === 'propose_remove_phone' }">{{ ph.value }}</span>
                    <span v-if="ph.conflictOwnerId" class="cell-hint warn">
                      {{ t('contacts.parser.report.matchesContact', { id: ph.conflictOwnerId }) }}
                    </span>
                    <span v-if="ph.verdict === 'propose_remove_phone'" class="cell-hint warn">
                      {{ verdictLabel(ph.verdict) }}<template v-if="reasonLabel(ph.reason)"> · {{ reasonLabel(ph.reason) }}</template><template v-if="ph.status !== 'pending'"> · {{ statusLabel(ph.status) }}</template>
                    </span>
                    <span v-else-if="ph.status !== 'pending'" class="cell-hint">
                      {{ statusLabel(ph.status) }}
                    </span>
                  </div>
                  <span v-if="!group.found.phones.length" class="dim">—</span>
                </td>
                <td
                  class="col-tags"
                  :class="{
                    'is-changed': group.found.tags.length,
                    'is-site-down-cell': group.siteDown,
                  }"
                >
                  <template v-if="group.found.tags.length">
                    <div
                      v-for="tp in group.found.tagProposals"
                      :key="tp.id"
                      class="found-line"
                    >
                      <el-checkbox
                        v-if="tp.status === 'pending' && canAcceptRow(tp)"
                        :model-value="selectedSet.has(tp.id)"
                        @change="(v) => toggleRow(tp.id, v)"
                      />
                      <span
                        class="tag-chip"
                        :class="{
                          'tag-down': isSiteDownTag(tp.after_json?.tag)
                            || /не принимает/i.test(String(tp.after_json?.tag || '')),
                          'tag-unchecked': /не проверена/i.test(String(tp.after_json?.tag || '')),
                        }"
                      >
                        {{ tp.after_json?.tag }}
                      </span>
                      <span v-if="tp.status === 'accepted'" class="cell-hint">авто</span>
                    </div>
                    <div v-if="group.found.tagHint" class="cell-hint">{{ group.found.tagHint }}</div>
                  </template>
                  <span v-else class="dim">—</span>
                </td>
                <td class="col-comment" :class="{ 'is-changed': Boolean(group.found.comment) }">
                  <template v-if="group.found.commentProposal">
                    <div class="found-line found-comment">
                      <el-checkbox
                        v-if="group.found.commentProposal.status === 'pending' && canAcceptRow(group.found.commentProposal)"
                        :model-value="selectedSet.has(group.found.commentProposal.id)"
                        @change="(v) => toggleRow(group.found.commentProposal.id, v)"
                      />
                      <span>{{ group.found.comment }}</span>
                    </div>
                  </template>
                  <span v-else class="dim">—</span>
                </td>
                <td class="col-link" :class="{ 'is-changed': group.found.links.length }">
                  <div
                    v-for="lk in group.found.links"
                    :key="lk.id"
                    class="found-line"
                  >
                    <el-checkbox
                      v-if="lk.status === 'pending' && canAcceptRow(lk)"
                      :model-value="selectedSet.has(lk.id)"
                      @change="(v) => toggleRow(lk.id, v)"
                    />
                    <a
                      v-if="lk.value"
                      class="contact-link"
                      :class="{ 'is-remove': lk.verdict === 'propose_remove_website' }"
                      :href="lk.value"
                      target="_blank"
                      rel="noopener noreferrer"
                    >{{ hostOf(lk.value) }}</a>
                    <span v-if="lk.verdict === 'propose_remove_website'" class="cell-hint warn">
                      {{ verdictLabel(lk.verdict) }}<template v-if="reasonLabel(lk.reason)"> · {{ reasonLabel(lk.reason) }}</template><template v-if="lk.status !== 'pending'"> · {{ statusLabel(lk.status) }}</template>
                    </span>
                    <span v-else-if="lk.verdict === 'review_identity'" class="cell-hint warn">
                      {{ verdictLabel(lk.verdict) }}
                    </span>
                    <span v-else-if="lk.status !== 'pending'" class="cell-hint">
                      {{ statusLabel(lk.status) }}
                    </span>
                  </div>
                  <span v-if="!group.found.links.length" class="dim">—</span>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <div v-if="total > pageSize" class="report-pager">
        <el-pagination
          layout="prev, pager, next, total"
          :total="total"
          :page-size="pageSize"
          :current-page="page"
          @current-change="onPage"
        />
      </div>
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import contactSiteParserService from '@/services/contactSiteParserService.js';

const { t } = useI18n();
const route = useRoute();

const loading = ref(false);
const deciding = ref(false);
const items = ref([]);
const contactsMap = ref({});
const total = ref(0);
const page = ref(1);
const pageSize = 50;
const selectedIds = ref([]);
const forceIdentity = ref(false);
const stoppingRun = ref(false);
const deletingRun = ref(false);

const filters = reactive({
  status: 'pending',
  field: '',
  verdict: '',
  source: '',
  runId: undefined,
  userId: undefined,
});

const selectedSet = computed(() => new Set(selectedIds.value));

function canAcceptRow(row) {
  return row?.verdict !== 'email_unreachable' && row?.verdict !== 'draft_other_org';
}

function evidenceOf(row) {
  return row?.evidence_json && typeof row.evidence_json === 'object' ? row.evidence_json : {};
}

function hostOf(raw) {
  const url = String(raw || '').trim();
  if (!url) return '—';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url.slice(0, 40);
  }
}

function statusLabel(status) {
  const map = {
    pending: 'contacts.parser.report.statusPending',
    accepted: 'contacts.parser.report.statusAccepted',
    rejected: 'contacts.parser.report.statusRejected',
    stale: 'contacts.parser.report.statusStale',
  };
  return map[status] ? t(map[status]) : status || '—';
}

function reasonLabel(reason) {
  const map = {
    not_on_site: 'contacts.parser.report.notOnSite',
    mismatch: 'contacts.parser.report.reasonMismatch',
    requisite_or_invalid_code: 'contacts.parser.report.reasonJunkPhone',
  };
  return map[reason] ? t(map[reason]) : '';
}

function verdictLabel(verdict) {
  const map = {
    propose_website: 'contacts.parser.report.verdictWebsite',
    propose_email: 'contacts.parser.report.verdictEmail',
    propose_phone: 'contacts.parser.report.verdictPhone',
    propose_comment: 'contacts.parser.report.verdictComment',
    propose_site_tag: 'contacts.parser.report.verdictSiteTag',
    propose_email_tag: 'contacts.parser.report.verdictEmailTag',
    review_identity: 'contacts.parser.report.verdictIdentity',
    email_unreachable: 'contacts.parser.report.verdictEmailDead',
    propose_remove_email: 'contacts.parser.report.verdictRemoveEmail',
    propose_remove_phone: 'contacts.parser.report.verdictRemovePhone',
    propose_remove_website: 'contacts.parser.report.verdictRemoveWebsite',
  };
  return map[verdict] ? t(map[verdict]) : verdict || '—';
}

function isSiteDownTag(tag) {
  return /не отвечает|не найден|закрыт|403|404/i.test(String(tag || ''));
}

const contactGroups = computed(() => {
  const byUser = new Map();
  for (const row of items.value) {
    const uid = Number(row.user_id);
    if (!byUser.has(uid)) byUser.set(uid, []);
    byUser.get(uid).push(row);
  }

  const groups = [];
  for (const [userId, rows] of byUser) {
    const snap = contactsMap.value[userId] || contactsMap.value[String(userId)] || {};
    const tagRows = rows.filter((r) => r.field === 'tag');
    const beforeTags = tagRows
      .map((r) => r.before_json?.tag)
      .filter(Boolean)
      .map(String);
    const snapTags = Array.isArray(snap.tags) ? snap.tags.map(String) : [];

    const current = {
      name: snap.name || '',
      inns: Array.isArray(snap.inns) ? snap.inns.map(String) : [],
      email: (snap.emails || []).join(', '),
      phone: (snap.phones || []).join(', '),
      tags: [...new Set([...snapTags, ...beforeTags])],
      comment: snap.comment || '',
      link: snap.website || snap.link || '',
    };

    const found = {
      name: '',
      nameChanged: false,
      identityHint: '',
      identityProposal: null,
      innSignalLabel: '',
      innHint: '',
      innTrustHint: '',
      innOk: false,
      innBad: false,
      emails: [],
      phones: [],
      tags: [],
      tagHint: '',
      tagProposals: [],
      comment: '',
      commentProposal: null,
      links: [],
    };

    const runIds = new Set();
    const statuses = new Set();
    let siteDown = false;
    let hasEmailDead = false;

    for (const row of rows) {
      runIds.add(row.run_id);
      statuses.add(row.status);
      const after = row.after_json && typeof row.after_json === 'object' ? row.after_json : {};
      const before = row.before_json && typeof row.before_json === 'object' ? row.before_json : {};
      const ev = evidenceOf(row);

      const crmInns = Array.isArray(ev.inns_from_crm) ? ev.inns_from_crm.map(String) : [];
      const siteEvidence = Array.isArray(ev.sites) ? ev.sites : [];
      const siteInns = [...new Set(siteEvidence.flatMap((site) =>
        Array.isArray(site.inns_on_site) ? site.inns_on_site.map(String) : []
      ))];
      const matchedSite = siteEvidence.find((site) => site.inn_matched_crm);
      const mismatchSite = siteEvidence.find((site) => site.reason === 'inn_mismatch');
      if (!current.inns.length && crmInns.length) current.inns = crmInns;
      if (siteInns.length) {
        found.innHint = t('contacts.parser.report.innOnSite', { inns: siteInns.join(', ') });
      }
      if (matchedSite) {
        found.innOk = true;
        found.innBad = false;
        found.innSignalLabel = t('contacts.parser.report.innMatch');
        found.innTrustHint = t('contacts.parser.report.innReasonOnSite');
      } else if (mismatchSite && !found.innOk) {
        found.innBad = true;
        found.innSignalLabel = t('contacts.parser.report.innSiteOther');
      } else if (!found.innSignalLabel && crmInns.length && siteEvidence.length) {
        found.innSignalLabel = t('contacts.parser.report.innNoneOnSite');
      } else if (!found.innSignalLabel && !crmInns.length) {
        found.innSignalLabel = t('contacts.parser.report.innMissingCrm');
      }
      if (['propose_email', 'email_unreachable', 'propose_remove_email'].includes(row.verdict)) {
        const email = String(after.email || '').trim();
        if (email) {
          found.emails.push({
            id: row.id,
            value: email,
            verdict: row.verdict,
            reason: ev.reason || null,
            status: row.status,
            conflictOwnerId: Number(ev.identity_conflict?.owner_user_id) || null,
          });
        }
        if (row.verdict === 'email_unreachable' || (row.verdict === 'propose_remove_email' && ev.reason !== 'not_on_site')) {
          hasEmailDead = true;
        }
        // Пока почта только в «Нашёл» (pending) — в тегах показать перспективу после Accept.
        if (
          row.verdict === 'propose_email'
          && row.status === 'pending'
          && after.make_primary
          && !found.tags.includes('Почта принимает')
        ) {
          found.tags.push('Почта принимает');
          found.tagProposals.push({
            id: `foreshadow-${row.id}`,
            status: 'accepted',
            after_json: { tag: 'Почта принимает' },
            verdict: 'propose_email_tag',
          });
        }
      }

      if (row.verdict === 'propose_phone' || row.verdict === 'propose_remove_phone') {
        const phone = String(after.phone || '').trim();
        if (phone) {
          found.phones.push({
            id: row.id,
            value: phone,
            verdict: row.verdict,
            reason: ev.reason || null,
            status: row.status,
            conflictOwnerId: Number(ev.identity_conflict?.owner_user_id) || null,
          });
        }
      }

      if (row.verdict === 'propose_site_tag' || row.verdict === 'propose_email_tag') {
        const tagVal = String(after.tag || '').trim();
        if (tagVal) {
          found.tags.push(tagVal);
          found.tagProposals.push(row);
        }
        if (before.tag && !current.tags.includes(String(before.tag))) {
          current.tags.push(String(before.tag));
        }
        const err = ev.error || (Array.isArray(ev.errors) && ev.errors[0]?.error) || '';
        if (err) found.tagHint = String(err).slice(0, 100);
        if (isSiteDownTag(tagVal)) siteDown = true;
      }

      if (row.verdict === 'propose_comment' || row.field === 'comment') {
        const c = String(after.comment || '').trim();
        if (c) {
          found.comment = c.length > 280 ? `${c.slice(0, 280)}…` : c;
          found.commentProposal = row;
        }
        if (!current.comment && before.comment) current.comment = String(before.comment);
      }

      if (
        row.verdict === 'propose_website'
        || row.verdict === 'review_identity'
        || (row.field === 'website' && after.website)
      ) {
        const site = String(after.website || ev.source_url || ev.target_url || '').trim();
        if (site) {
          found.links.push({
            id: row.id,
            value: site,
            verdict: row.verdict,
            reason: ev.reason || null,
            status: row.status,
          });
        }
      }

      if (row.verdict === 'review_identity' || row.field === 'identity') {
        const nm = String(after.name || '').trim();
        const inn = after.inn ? `ИНН ${after.inn}` : '';
        if (nm || inn) {
          found.name = [nm, inn].filter(Boolean).join(' · ');
          found.nameChanged = Boolean(nm && nm !== current.name);
          found.identityHint = verdictLabel('review_identity');
        }
        found.identityProposal = row;
      }

      if (!current.email && Array.isArray(before.emails) && before.emails.length) {
        current.email = before.emails.join(', ');
      }
      if (!current.phone && Array.isArray(before.phones) && before.phones.length) {
        current.phone = before.phones.join(', ');
      }
      if (!current.link && before.website) {
        current.link = String(before.website);
      }
    }

    const selectableIds = rows
      .filter((r) => r.status === 'pending' && canAcceptRow(r))
      .map((r) => r.id);

    const statusList = [...statuses];
    const statusSummary = statusList.length === 1
      ? statusLabel(statusList[0])
      : statusList.map((s) => statusLabel(s)).join(' · ');

    groups.push({
      userId,
      current,
      found,
      selectableIds,
      siteDown,
      hasEmailDead,
      runLabel: [...runIds].map((id) => `#${id}`).join(', '),
      statusSummary,
      rows,
    });
  }

  return groups;
});

const selectablePageIds = computed(() =>
  contactGroups.value.flatMap((g) => g.selectableIds)
);

const selectAllPage = computed(() => {
  const ids = selectablePageIds.value;
  return ids.length > 0 && ids.every((id) => selectedSet.value.has(id));
});

const pageIndeterminate = computed(() => {
  const ids = selectablePageIds.value;
  const n = ids.filter((id) => selectedSet.value.has(id)).length;
  return n > 0 && n < ids.length;
});

function groupAllSelected(group) {
  const ids = group.selectableIds;
  return ids.length > 0 && ids.every((id) => selectedSet.value.has(id));
}

function groupIndeterminate(group) {
  const ids = group.selectableIds;
  const n = ids.filter((id) => selectedSet.value.has(id)).length;
  return n > 0 && n < ids.length;
}

function toggleRow(id, on) {
  if (on) {
    if (!selectedIds.value.includes(id)) selectedIds.value = [...selectedIds.value, id];
  } else {
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
  }
}

function toggleGroup(group, on) {
  const ids = group.selectableIds;
  if (on) {
    const set = new Set(selectedIds.value);
    ids.forEach((id) => set.add(id));
    selectedIds.value = [...set];
  } else {
    const drop = new Set(ids);
    selectedIds.value = selectedIds.value.filter((id) => !drop.has(id));
  }
}

function togglePage(on) {
  const ids = selectablePageIds.value;
  if (on) {
    const set = new Set(selectedIds.value);
    ids.forEach((id) => set.add(id));
    selectedIds.value = [...set];
  } else {
    const drop = new Set(ids);
    selectedIds.value = selectedIds.value.filter((id) => !drop.has(id));
  }
}

function filterPayload() {
  return {
    status: filters.status || 'pending',
    field: filters.field || undefined,
    verdict: filters.verdict || undefined,
    source: filters.source || undefined,
    run_id: filters.runId || undefined,
    user_id: filters.userId || undefined,
    limit: pageSize,
    offset: (page.value - 1) * pageSize,
  };
}

async function reload() {
  loading.value = true;
  try {
    const data = await contactSiteParserService.listProposals(filterPayload());
    items.value = data.items || [];
    contactsMap.value = data.contacts || {};
    total.value = data.total || 0;
    selectedIds.value = items.value
      .filter((r) => r.status === 'pending' && String(r.verdict).startsWith('propose_remove_'))
      .map((r) => r.id);
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.parser.report.loadError'));
  } finally {
    loading.value = false;
  }
}

function onPage(p) {
  page.value = p;
  reload();
}

async function decide(action, { ids = null, allMatching = false } = {}) {
  deciding.value = true;
  try {
    const payload = {
      force_identity: forceIdentity.value,
    };
    if (allMatching) {
      payload.all_matching = true;
      payload.status = filters.status || 'pending';
      if (filters.field) payload.field = filters.field;
      if (filters.verdict) payload.verdict = filters.verdict;
      if (filters.source) payload.source = filters.source;
      if (filters.runId) payload.run_id = filters.runId;
      if (filters.userId) payload.user_id = filters.userId;
    } else {
      payload.ids = ids || selectedIds.value;
    }
    const data = action === 'accept'
      ? await contactSiteParserService.acceptProposals(payload)
      : await contactSiteParserService.rejectProposals(payload);
    const parts = [];
    if (data.accepted) parts.push(`accept ${data.accepted}`);
    if (data.rejected) parts.push(`reject ${data.rejected}`);
    if (data.failed) parts.push(`fail ${data.failed}`);
    ElMessage.success(parts.join(' · ') || 'OK');
    const staleFails = (data.results || []).filter((r) => r.error === 'stale');
    if (staleFails.length) {
      ElMessage.warning(t('contacts.parser.report.staleHint', { count: staleFails.length }));
    }
    const needConfirm = (data.results || []).filter((r) => r.error === 'review_identity_needs_confirm');
    if (needConfirm.length) {
      ElMessage.warning(t('contacts.parser.report.forceIdentityHint', { count: needConfirm.length }));
    }
    const taken = (data.results || []).filter((r) => r.error === 'identity_taken');
    if (taken.length) {
      ElMessage.warning(t('contacts.parser.report.identityTakenHint', { count: taken.length }));
    }
    await reload();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.parser.report.decideError'));
  } finally {
    deciding.value = false;
  }
}

async function acceptSelected() {
  await decide('accept');
}

async function rejectSelected() {
  await decide('reject');
}

async function acceptAllMatching() {
  try {
    await ElMessageBox.confirm(
      t('contacts.parser.report.acceptAllConfirm', { count: total.value }),
      { type: 'warning' }
    );
  } catch {
    return;
  }
  await decide('accept', { allMatching: true });
}

async function rejectAllMatching() {
  try {
    await ElMessageBox.confirm(
      t('contacts.parser.report.rejectAllConfirm', { count: total.value }),
      { type: 'warning' }
    );
  } catch {
    return;
  }
  await decide('reject', { allMatching: true });
}

async function stopFilteredRun() {
  if (!filters.runId) return;
  stoppingRun.value = true;
  try {
    await contactSiteParserService.cancelProposeRun(filters.runId);
    ElMessage.success(t('contacts.parser.stopRequested', { id: filters.runId }));
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.parser.stopError'));
  } finally {
    stoppingRun.value = false;
  }
}

async function deleteFilteredRun() {
  if (!filters.runId) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.parser.deleteRunConfirm', { id: filters.runId }),
      { type: 'warning' }
    );
  } catch {
    return;
  }
  deletingRun.value = true;
  try {
    await contactSiteParserService.deleteProposeRun(filters.runId);
    ElMessage.success(t('contacts.parser.deleteRunDone', { id: filters.runId }));
    filters.runId = undefined;
    await reload();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.parser.deleteRunError'));
  } finally {
    deletingRun.value = false;
  }
}

onMounted(() => {
  const q = route.query?.run_id ?? route.query?.runId;
  const n = Number(q);
  if (Number.isInteger(n) && n > 0) filters.runId = n;
  return reload();
});
</script>

<style scoped>
.report-lead {
  margin: 0 0 var(--spacing-md, 0.75rem);
  color: var(--color-text-light, #6b7280);
  font-size: 0.95rem;
  line-height: 1.4;
}

.report-toolbar {
  margin-bottom: 12px;
}

.report-filters :deep(.el-form-item) {
  margin-bottom: 8px;
}

.report-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  margin-bottom: 14px;
}

.force-identity {
  margin-left: 4px;
}

.report-empty {
  color: var(--color-text-light, #6b7280);
}

.report-table-wrap {
  overflow-x: auto;
}

.report-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}

.report-table th,
.report-table td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--color-border, #e5e7eb);
  vertical-align: top;
}

.report-table th {
  font-weight: 600;
  white-space: nowrap;
}

.row-current td {
  background: color-mix(in srgb, var(--color-bg, #f9fafb) 80%, transparent);
  color: var(--color-text-light, #4b5563);
}

.row-found.group-end td {
  border-bottom: 2px solid var(--color-border, #d1d5db);
}

.col-check {
  width: 36px;
}

.col-kind {
  width: 88px;
  white-space: nowrap;
}

.col-id {
  width: 72px;
  white-space: nowrap;
}

.col-name {
  min-width: 140px;
  max-width: 200px;
  word-break: break-word;
}

.col-inn {
  min-width: 150px;
  max-width: 220px;
  word-break: break-word;
}

.inn-value {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.is-inn-ok {
  background: color-mix(in srgb, #bbf7d0 35%, transparent);
}

.is-inn-bad {
  background: color-mix(in srgb, #fecaca 42%, transparent);
}

.col-email {
  min-width: 160px;
  max-width: 240px;
  word-break: break-word;
}

.col-phone {
  min-width: 120px;
  max-width: 180px;
  word-break: break-word;
}

.col-tags {
  min-width: 120px;
  max-width: 180px;
}

.col-comment {
  min-width: 180px;
  max-width: 320px;
  white-space: pre-wrap;
  word-break: break-word;
}

.col-link {
  min-width: 120px;
  max-width: 180px;
  word-break: break-word;
}

.kind-badge {
  display: inline-block;
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 3px;
}

.kind-current {
  background: color-mix(in srgb, #9ca3af 25%, transparent);
  color: #4b5563;
}

.kind-found {
  background: color-mix(in srgb, #2563eb 18%, transparent);
  color: #1d4ed8;
}

.tag-chip {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 3px;
  background: color-mix(in srgb, #10b981 18%, transparent);
  font-size: 0.8rem;
}

.tag-chip.tag-down,
.is-site-down-cell .tag-chip {
  background: color-mix(in srgb, #ef4444 22%, transparent);
}

.tag-chip.tag-unchecked {
  background: color-mix(in srgb, #f59e0b 22%, transparent);
}

.found-line {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6px;
  margin-bottom: 4px;
}

.found-comment {
  align-items: flex-start;
}

.is-changed {
  background: color-mix(in srgb, #bfdbfe 28%, transparent);
}

.cell-hint {
  display: block;
  margin-top: 2px;
  font-size: 0.72rem;
  color: var(--color-text-light, #6b7280);
  line-height: 1.3;
}

.cell-hint.warn {
  color: #b45309;
}

.cell-hint.ok {
  color: #15803d;
}

.meta-hint,
.meta-status {
  font-size: 0.72rem;
  color: var(--color-text-light, #6b7280);
  margin-top: 4px;
}

.dim {
  color: var(--color-text-light, #9ca3af);
}

.contact-link {
  color: var(--color-primary, #2563eb);
  text-decoration: none;
}

.is-disabled {
  opacity: 0.75;
}

.is-site-down td {
  background: color-mix(in srgb, #fecaca 28%, transparent);
}

.found-line .is-remove {
  text-decoration: line-through;
}

.is-email-dead .found-line.is-dead {
  background: color-mix(in srgb, #fde68a 45%, transparent);
  padding: 2px 4px;
  border-radius: 3px;
}

.report-pager {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}
</style>
