<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  This software is proprietary and confidential.
  Unauthorized copying, modification, or distribution is prohibited.

  For licensing inquiries: info@hb3-accelerator.com
  Website: https://hb3-accelerator.com
  GitHub: https://github.com/VC-HB3-Accelerator
-->

<template>
  <div class="contact-profile">
    <section class="info-card">
      <div class="info-grid">
        <h3 class="profile-section-title">{{ t('contacts.details.sectionMain') }}</h3>

        <div class="info-row">
          <span class="info-label">{{ t('contacts.details.name') }}</span>
          <span class="info-value">
            <template v-if="canEditPersonalContactFields || isOwnProfile">
              <input v-model="editableName" class="edit-input" @blur="saveName" @keyup.enter="saveName" />
              <span v-if="isSavingName" class="saving">{{ t('common.saving') }}</span>
            </template>
            <template v-else>{{ contact.name || '-' }}</template>
          </span>
        </div>

        <div v-if="canEditSharedContactProfile" class="info-row">
          <span class="info-label">{{ t('contacts.details.language') }}</span>
          <span class="info-value">
            <div class="multi-select">
              <div class="selected-langs">
                <span v-for="lang in selectedLanguages" :key="lang" class="lang-tag">
                  {{ getLanguageLabel(lang) }}
                  <span v-if="canEditSharedContactProfile" class="remove-tag" @click="removeLanguage(lang)">×</span>
                </span>
                <input
                  v-if="canEditSharedContactProfile"
                  v-model="langInput"
                  @focus="showLangDropdown = true"
                  @input="showLangDropdown = true"
                  @keydown.enter.prevent="addLanguageFromInput"
                  class="lang-input"
                  :placeholder="t('contacts.details.addLanguage')"
                />
              </div>
              <ul v-if="showLangDropdown && canEditSharedContactProfile" class="lang-dropdown">
                <li
                  v-for="lang in filteredLanguages"
                  :key="lang.value"
                  @mousedown.prevent="addLanguage(lang.value)"
                  :class="{ selected: selectedLanguages.includes(lang.value) }"
                >
                  {{ lang.label }}
                </li>
              </ul>
            </div>
            <span v-if="isSavingLangs" class="saving">{{ t('common.saving') }}</span>
          </span>
        </div>

        <h3 class="profile-section-title">{{ t('contacts.details.sectionContacts') }}</h3>

        <div class="info-row info-row--stack">
          <span class="info-label">{{ t('contacts.details.email') }}</span>
          <span class="info-value info-value--stack">
            <template v-if="isCreateMode && canEditContacts">
              <input
                v-model="draftEmail"
                class="edit-input"
                type="email"
                :placeholder="t('contacts.email')"
              />
            </template>
            <template v-else-if="isOwnProfile">
              <div
                v-for="row in emailRows"
                :key="row.id || row._key"
                class="identity-line"
              >
                <label class="identity-primary" :title="t('contacts.details.selfPrimaryEmailHint')">
                  <input
                    type="radio"
                    name="primary-email"
                    :checked="row.is_primary"
                    :disabled="identityBusy || !row.id"
                    @change="setOwnPrimaryEmail(row)"
                  />
                  <span>{{ t('contacts.details.primaryShort') }}</span>
                </label>
                <input
                  class="edit-input identity-value"
                  type="email"
                  :value="row.value"
                  readonly
                  :title="t('contacts.details.selfEmailReadonlyHint')"
                />
                <input
                  v-if="canEditSharedContactProfile"
                  v-model="row.label"
                  class="edit-input identity-label"
                  :placeholder="t('contacts.details.labelPlaceholder')"
                  maxlength="80"
                  @blur="persistIdentityRow(row, 'email')"
                />
                <span v-else-if="row.label" class="identity-label-text">{{ row.label }}</span>
                <button
                  v-if="!row.is_primary && canEditSharedContactProfile"
                  type="button"
                  class="identity-remove"
                  :disabled="identityBusy"
                  :title="t('contacts.details.removeIdentity')"
                  @click="removeIdentityRow(row, 'email')"
                >×</button>
                <span
                  v-else-if="row.is_primary"
                  class="identity-remove-placeholder"
                  :title="t('contacts.details.selfPrimaryDeleteHint')"
                ></span>
              </div>
              <button
                v-if="!showOwnEmailVerify"
                type="button"
                class="identity-add"
                :disabled="identityBusy"
                @click="showOwnEmailVerify = true"
              >{{ t('contacts.details.verifyAddEmail') }}</button>
              <div v-if="showOwnEmailVerify" class="own-verify-panel">
                <EmailConnect @success="onOwnEmailLinked" @close="showOwnEmailVerify = false">
                  <template #actions>
                    <button type="button" class="btn btn-outline" @click="showOwnEmailVerify = false">
                      {{ t('common.cancel') }}
                    </button>
                  </template>
                </EmailConnect>
              </div>
              <label class="notify-email-toggle">
                <input
                  type="checkbox"
                  :checked="contact?.notify_messages_email !== false"
                  :disabled="notifyEmailBusy"
                  @change="toggleNotifyMessagesEmail($event.target.checked)"
                />
                <span>{{ t('contacts.details.notifyMessagesEmail') }}</span>
              </label>
            </template>
            <template v-else-if="canEditSharedContactProfile">
              <div
                v-for="row in emailRows"
                :key="row.id || row._key"
                class="identity-line"
              >
                <label class="identity-primary" :title="t('contacts.details.primaryHint')">
                  <input
                    type="radio"
                    name="primary-email"
                    :checked="row.is_primary"
                    :disabled="identityBusy"
                    @change="setPrimaryIdentity(row, 'email')"
                  />
                  <span>{{ t('contacts.details.primaryShort') }}</span>
                </label>
                <input
                  v-model="row.value"
                  class="edit-input identity-value"
                  type="email"
                  :placeholder="t('contacts.email')"
                  @blur="persistIdentityRow(row, 'email')"
                  @keyup.enter="persistIdentityRow(row, 'email')"
                />
                <input
                  v-model="row.label"
                  class="edit-input identity-label"
                  :placeholder="t('contacts.details.labelPlaceholder')"
                  maxlength="80"
                  @blur="persistIdentityRow(row, 'email')"
                />
                <button
                  type="button"
                  class="identity-remove"
                  :disabled="identityBusy"
                  :title="t('contacts.details.removeIdentity')"
                  @click="removeIdentityRow(row, 'email')"
                >×</button>
              </div>
              <button
                type="button"
                class="identity-add"
                :disabled="identityBusy"
                @click="addIdentityRow('email')"
              >{{ t('contacts.details.addEmail') }}</button>
            </template>
            <template v-else>
              <div v-for="row in emailRows" :key="row.id || row.value" class="identity-line identity-line--readonly">
                <span class="identity-primary-badge" v-if="row.is_primary">{{ t('contacts.details.primaryShort') }}</span>
                <span
                  class="personal-field"
                  :class="{ 'personal-field--revealed': isFieldRevealed('email-' + (row.id || row.value)) }"
                  @click="toggleFieldReveal('email-' + (row.id || row.value))"
                >{{ getPersonalFieldDisplay('email-' + (row.id || row.value), row.value) }}</span>
                <span v-if="row.label" class="identity-label-text">{{ row.label }}</span>
              </div>
              <span v-if="!emailRows.length">-</span>
            </template>
            <label
              v-if="!isCreateMode && identityPresent('email')"
              class="consent-check"
              :class="{ 'consent-check--readonly': !consentGranted('email') }"
              :title="consentGranted('email') ? t('contacts.details.consentCheckboxTitle') : t('contacts.details.consentCheckboxReadonly')"
            >
              <input
                type="checkbox"
                :checked="consentGranted('email')"
                :disabled="!canRevokeConsent || consentBusy === 'email' || !consentGranted('email')"
                @change="onConsentToggle('email', $event)"
              />
              <span>{{ t('contacts.details.consentCheckbox') }}</span>
            </label>
            <details v-if="primaryEmailHistory.length" class="primary-history">
              <summary>{{ t('contacts.details.primaryEmailHistory') }}</summary>
              <ul>
                <li v-for="item in primaryEmailHistory" :key="item.id">
                  <span class="primary-history-date">{{ formatHistoryDate(item.created_at) }}</span>
                  <span v-if="item.action === 'detached_on_login'">
                    {{ t('contacts.details.primaryEmailHistoryDetached', { from: item.old_value || '-', actor: item.actor_id || '-' }) }}
                  </span>
                  <span v-else>
                    {{ t('contacts.details.primaryEmailHistoryChanged', { from: item.old_value || '-', to: item.new_value || '-' }) }}
                    <template v-if="item.via_code">· {{ t('contacts.details.primaryEmailHistoryByCode') }}</template>
                    <template v-else-if="item.actor_id">· {{ t('contacts.details.primaryEmailHistoryBy', { actor: item.actor_id }) }}</template>
                  </span>
                </li>
              </ul>
            </details>
          </span>
        </div>

        <div class="info-row info-row--stack">
          <span class="info-label">{{ t('contacts.details.phone') }}</span>
          <span class="info-value info-value--stack">
            <template v-if="isCreateMode && canEditContacts">
              <input
                v-model="draftPhone"
                class="edit-input"
                type="tel"
                :placeholder="t('contacts.phone')"
              />
            </template>
            <template v-else-if="canEditSharedContactProfile">
              <div
                v-for="row in phoneRows"
                :key="row.id || row._key"
                class="identity-line"
              >
                <label class="identity-primary" :title="t('contacts.details.primaryHint')">
                  <input
                    type="radio"
                    name="primary-phone"
                    :checked="row.is_primary"
                    :disabled="identityBusy"
                    @change="setPrimaryIdentity(row, 'phone')"
                  />
                  <span>{{ t('contacts.details.primaryShort') }}</span>
                </label>
                <input
                  v-model="row.value"
                  class="edit-input identity-value"
                  type="tel"
                  :placeholder="t('contacts.phone')"
                  @blur="persistIdentityRow(row, 'phone')"
                  @keyup.enter="persistIdentityRow(row, 'phone')"
                />
                <input
                  v-model="row.label"
                  class="edit-input identity-label"
                  :placeholder="t('contacts.details.labelPlaceholder')"
                  maxlength="80"
                  @blur="persistIdentityRow(row, 'phone')"
                />
                <button
                  type="button"
                  class="identity-remove"
                  :disabled="identityBusy"
                  :title="t('contacts.details.removeIdentity')"
                  @click="removeIdentityRow(row, 'phone')"
                >×</button>
              </div>
              <button
                type="button"
                class="identity-add"
                :disabled="identityBusy"
                @click="addIdentityRow('phone')"
              >{{ t('contacts.details.addPhone') }}</button>
            </template>
            <template v-else>
              <div v-for="row in phoneRows" :key="row.id || row.value" class="identity-line identity-line--readonly">
                <span class="identity-primary-badge" v-if="row.is_primary">{{ t('contacts.details.primaryShort') }}</span>
                <span
                  class="personal-field"
                  :class="{ 'personal-field--revealed': isFieldRevealed('phone-' + (row.id || row.value)) }"
                  @click="toggleFieldReveal('phone-' + (row.id || row.value))"
                >{{ getPersonalFieldDisplay('phone-' + (row.id || row.value), row.value) }}</span>
                <span v-if="row.label" class="identity-label-text">{{ row.label }}</span>
              </div>
              <span v-if="!phoneRows.length">-</span>
            </template>
          </span>
        </div>

        <div class="info-row">
          <span class="info-label">{{ t('contacts.details.telegram') }}</span>
          <span class="info-value info-value--with-consent">
            <template v-if="isOwnProfile">
              <span
                v-if="contact.telegram"
                class="info-value personal-field personal-field--revealed"
              >{{ contact.telegram }}</span>
              <span v-else class="info-value">-</span>
              <button
                v-if="!showOwnTelegramVerify"
                type="button"
                class="identity-add"
                :disabled="ownTgLoading"
                @click="showOwnTelegramVerify = true"
              >{{ contact.telegram ? t('contacts.details.verifyChangeTelegram') : t('contacts.details.verifyAddTelegram') }}</button>
              <div v-if="showOwnTelegramVerify" class="own-verify-panel">
                <TelegramConnect
                  :bot-link="ownTgBotLink"
                  :error="ownTgError"
                  :is-loading="ownTgLoading"
                  @cancel="cancelOwnTelegramLink"
                  @request-link="requestOwnTelegramLink"
                />
              </div>
            </template>
            <input
              v-else-if="canEditSharedContactProfile"
              v-model="draftTelegram"
              class="edit-input"
              :placeholder="t('contacts.telegram')"
              @blur="saveIdentityField('telegram')"
              @keyup.enter="saveIdentityField('telegram')"
            />
            <span
              v-else
              class="info-value personal-field"
              :class="{ 'personal-field--revealed': isFieldRevealed('telegram') }"
              :title="getFieldTitle('telegram', contact.telegram)"
              @click="toggleFieldReveal('telegram')"
            >{{ getPersonalFieldDisplay('telegram', contact.telegram) }}</span>
            <label
              v-if="!isCreateMode && identityPresent('telegram')"
              class="consent-check"
              :class="{ 'consent-check--readonly': !consentGranted('telegram') }"
              :title="consentGranted('telegram') ? t('contacts.details.consentCheckboxTitle') : t('contacts.details.consentCheckboxReadonly')"
            >
              <input
                type="checkbox"
                :checked="consentGranted('telegram')"
                :disabled="!canRevokeConsent || consentBusy === 'telegram' || !consentGranted('telegram')"
                @change="onConsentToggle('telegram', $event)"
              />
              <span>{{ t('contacts.details.consentCheckbox') }}</span>
            </label>
          </span>
        </div>

        <div class="info-row">
          <span class="info-label">{{ t('contacts.details.wallet') }}</span>
          <span class="info-value info-value--with-consent">
            <input
              v-if="canEditSharedContactProfile"
              v-model="draftWallet"
              class="edit-input"
              :placeholder="t('contacts.wallet')"
              @blur="saveIdentityField('wallet')"
              @keyup.enter="saveIdentityField('wallet')"
            />
            <span
              v-else
              class="info-value personal-field"
              :class="{ 'personal-field--revealed': isFieldRevealed('wallet') }"
              :title="getFieldTitle('wallet', contact.wallet)"
              @click="toggleFieldReveal('wallet')"
            >{{ getPersonalFieldDisplay('wallet', contact.wallet) }}</span>
            <label
              v-if="!isCreateMode && identityPresent('wallet')"
              class="consent-check"
              :class="{ 'consent-check--readonly': !consentGranted('wallet') }"
              :title="consentGranted('wallet') ? t('contacts.details.consentCheckboxTitle') : t('contacts.details.consentCheckboxReadonly')"
            >
              <input
                type="checkbox"
                :checked="consentGranted('wallet')"
                :disabled="!canRevokeConsent || consentBusy === 'wallet' || !consentGranted('wallet')"
                @change="onConsentToggle('wallet', $event)"
              />
              <span>{{ t('contacts.details.consentCheckbox') }}</span>
            </label>
          </span>
        </div>

        <div v-if="!isCreateMode && canEditSharedContactProfile && !String(contact.id).startsWith('guest_')" class="info-row info-row--stack">
          <span class="info-label">{{ t('contacts.link') }}</span>
          <span class="info-value info-value--stack">
            <template v-if="canEditSharedContactProfile">
              <div
                v-for="row in websiteRows"
                :key="row.id || row._key"
                class="identity-line"
              >
                <label class="identity-primary" :title="t('contacts.details.primaryHintWebsite')">
                  <input
                    type="radio"
                    name="primary-website"
                    :checked="row.is_primary"
                    :disabled="identityBusy"
                    @change="setPrimaryIdentity(row, 'website')"
                  />
                  <span>{{ t('contacts.details.primaryShort') }}</span>
                </label>
                <input
                  v-model="row.value"
                  class="edit-input identity-value"
                  type="url"
                  :placeholder="t('contacts.link')"
                  @blur="persistIdentityRow(row, 'website')"
                  @keyup.enter="persistIdentityRow(row, 'website')"
                />
                <input
                  v-model="row.label"
                  class="edit-input identity-label"
                  :placeholder="t('contacts.details.labelPlaceholder')"
                  maxlength="80"
                  @blur="persistIdentityRow(row, 'website')"
                />
                <button
                  type="button"
                  class="identity-remove"
                  :disabled="identityBusy"
                  :title="t('contacts.details.removeIdentity')"
                  @click="removeIdentityRow(row, 'website')"
                >×</button>
              </div>
              <button
                type="button"
                class="identity-add"
                :disabled="identityBusy"
                @click="addIdentityRow('website')"
              >{{ t('contacts.details.addWebsite') }}</button>
            </template>
            <template v-else>
              <div v-for="row in websiteRows" :key="row.id || row.value" class="identity-line identity-line--readonly">
                <span v-if="row.is_primary" class="identity-primary-badge">{{ t('contacts.details.primaryShort') }}</span>
                <a :href="row.value" target="_blank" rel="noopener noreferrer">{{ row.value }}</a>
                <span v-if="row.label" class="identity-label-text">{{ row.label }}</span>
              </div>
              <span v-if="!websiteRows.length">-</span>
            </template>
          </span>
        </div>

        <div v-if="!isCreateMode" class="info-row consent-policy-row">
          <span class="info-label">{{ t('contacts.details.consentsLabel') }}</span>
          <span class="info-value">
            <a
              class="consent-policy-link"
              :href="privacyDocsUrl"
              target="_blank"
              rel="noopener noreferrer"
            >{{ t('contacts.details.privacyLink') }}</a>
            <span class="consent-policy-hint">{{ t('contacts.details.consentsHint') }}</span>
          </span>
        </div>

        <h3 v-if="showNotesSection" class="profile-section-title">{{ t('contacts.details.sectionNotes') }}</h3>

        <div v-if="!isCreateMode && canEditPersonalContactFields && !canEditSharedContactProfile" class="info-row info-row--tags">
          <span class="info-label">{{ t('contacts.myTags') }}</span>
          <span class="info-value">
            <span v-for="tag in myUserTags" :key="'my-' + tag.id" class="user-tag">
              {{ tag.name }}
              <span class="remove-tag" @click="removeMyUserTag(tag.id)">×</span>
            </span>
            <el-button size="small" type="primary" plain @click="openMyTagModal">
              {{ t('contacts.details.addTag') }}
            </el-button>
          </span>
        </div>

        <div v-if="!isCreateMode && canEditSharedContactProfile" class="info-row info-row--tags">
          <span class="info-label">{{ t('contacts.crmTags') }}</span>
          <span class="info-value">
            <span v-for="tag in userTags" :key="tag.id" class="user-tag">
              {{ tag.name }}
              <span v-if="canManageTags" class="remove-tag" @click="removeUserTag(tag.id)">×</span>
            </span>
            <el-button v-if="canManageTags" size="small" type="primary" plain @click="openTagModal">
              {{ t('contacts.details.addTag') }}
            </el-button>
          </span>
        </div>

        <div v-if="!isCreateMode && !String(contact.id).startsWith('guest_')" class="info-row">
          <span class="info-label">{{ t('contacts.comment') }}</span>
          <span class="info-value">
            <textarea
              v-if="canEditPersonalContactFields"
              v-model="draftComment"
              class="edit-textarea"
              rows="3"
              @blur="saveContactExtras"
            />
            <template v-else>{{ stripAutoEnrichMarkers(contact.crm_comment) || '-' }}</template>
          </span>
        </div>

        <div v-if="!isCreateMode && canEditPersonalContactFields && !String(contact.id).startsWith('guest_')" class="info-row">
          <span class="info-label">{{ t('contacts.file') }}</span>
          <span class="info-value contact-files">
            <div v-if="contactFiles.length" class="contact-files__list">
              <div v-for="file in contactFiles" :key="file.id" class="contact-files__item">
                <a :href="file.url" target="_blank" rel="noopener noreferrer">{{ file.originalName }}</a>
                <button
                  type="button"
                  class="contact-files__remove"
                  @click="removeContactFile(file.id)"
                >×</button>
              </div>
            </div>
            <span v-else>-</span>
            <label class="contact-files__upload">
              <input type="file" class="contact-files__input" @change="onContactFileSelected" />
              {{ isUploadingFile ? t('common.saving') : t('contacts.file') }}
            </label>
          </span>
        </div>

        <h3 v-if="!isCreateMode" class="profile-section-title">
          <button
            type="button"
            class="profile-section-toggle"
            :aria-expanded="serviceSectionOpen"
            @click="serviceSectionOpen = !serviceSectionOpen"
          >
            <span class="profile-section-toggle__arrow" :class="{ 'is-open': serviceSectionOpen }">▸</span>
            {{ t('contacts.details.sectionService') }}
          </button>
        </h3>

        <div v-if="!isCreateMode && serviceSectionOpen" class="info-row info-row--meta">
          <span class="info-label">{{ t('contacts.details.userId') }}</span>
          <span class="info-value info-value--meta">{{ contact.id }}</span>
        </div>

        <div v-if="!isCreateMode && serviceSectionOpen" class="info-row info-row--meta">
          <span class="info-label">{{ t('contacts.details.createdAt') }}</span>
          <span class="info-value info-value--meta">{{ formatDate(contact.created_at) }}</span>
        </div>

        <div v-if="!isCreateMode && serviceSectionOpen" class="info-row info-row--meta">
          <span class="info-label">{{ t('contacts.details.lastMessageDate') }}</span>
          <span class="info-value info-value--meta">{{ formatDate(lastMessageDate) }}</span>
        </div>

        <div v-if="!isCreateMode && serviceSectionOpen && canEditSharedContactProfile" class="info-row">
          <span class="info-label">{{ t('contacts.details.blockStatus') }}</span>
          <span class="info-value block-user-value">
            <span v-if="contact.is_blocked" class="blocked-status">{{ t('contacts.details.blocked') }}</span>
            <span v-else class="unblocked-status">{{ t('contacts.details.unblocked') }}</span>
            <template v-if="canBlockUsers">
              <el-button v-if="!contact.is_blocked" type="danger" size="small" plain @click="blockUser">
                {{ t('contacts.details.block') }}
              </el-button>
              <el-button v-else type="success" size="small" plain @click="unblockUser">
                {{ t('contacts.details.unblock') }}
              </el-button>
            </template>
          </span>
        </div>
      </div>

      <div v-if="isCreateMode && canEditContacts" class="contact-actions">
        <div class="contact-actions__buttons">
          <el-button type="primary" :loading="isSavingCreate" @click="saveNewContact">
            {{ t('contacts.create.save') }}
          </el-button>
          <el-button @click="cancelCreate">{{ t('contacts.create.cancel') }}</el-button>
        </div>
      </div>

      <template v-else-if="serviceSectionOpen">
        <div v-if="canDeleteData" class="contact-actions">
          <div class="contact-actions__buttons">
            <el-button type="warning" plain @click="deleteMessagesHistory">
              {{ t('contacts.details.deleteHistory') }}
            </el-button>
            <el-button type="danger" plain @click="deleteContact">
              {{ t('contacts.details.deleteContact') }}
            </el-button>
          </div>
        </div>
        <div v-else-if="canEditPersonalContactFields && !canEditSharedContactProfile && !isOwnProfile" class="contact-actions">
          <div class="contact-actions__buttons">
            <el-button type="danger" plain @click="unlinkFromMyList">
              {{ t('contacts.details.unlinkFromList') }}
            </el-button>
          </div>
        </div>
      </template>
    </section>

    <el-dialog v-if="canManageTags" v-model="showTagModal" :title="t('contacts.details.addTagTitle')">
      <div v-if="allTags.length">
        <el-select
          v-model="selectedTags"
          multiple
          filterable
          :placeholder="t('contacts.details.selectTags')"
          class="tag-modal-select"
        >
          <el-option
            v-for="tag in allTags"
            :key="tag.id"
            :label="tag.name"
            :value="tag.id"
          />
        </el-select>
        <div class="tag-modal-hint">
          <strong>{{ t('contacts.details.existingTags') }}</strong>
          <span v-for="tag in allTags" :key="'list-' + tag.id" class="tag-modal-tag-item">
            {{ tag.name }}<span v-if="tag.description"> ({{ tag.description }})</span>
          </span>
        </div>
      </div>
      <div class="tag-modal-create">
        <el-input v-model="newTagName" :placeholder="t('contacts.details.newTag')" />
        <el-input v-model="newTagDescription" :placeholder="t('contacts.details.tagDescription')" />
        <el-button type="primary" @click="createTag">{{ t('contacts.details.createTag') }}</el-button>
      </div>
      <template #footer>
        <el-button @click="showTagModal = false">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="isSavingTags" @click="saveCrmTagsFromModal">
          {{ t('common.save') }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-if="canEditPersonalContactFields && !canEditSharedContactProfile" v-model="showMyTagModal" :title="t('contacts.myTags')">
      <div v-if="myAllTags.length">
        <el-select
          v-model="mySelectedTags"
          multiple
          filterable
          :placeholder="t('contacts.details.selectTags')"
          class="tag-modal-select"
        >
          <el-option
            v-for="tag in myAllTags"
            :key="tag.id"
            :label="tag.name"
            :value="tag.id"
          />
        </el-select>
      </div>
      <div class="tag-modal-create">
        <el-input v-model="myNewTagName" :placeholder="t('contacts.details.newTag')" />
        <el-input v-model="myNewTagDescription" :placeholder="t('contacts.details.tagDescription')" />
        <el-button type="primary" @click="createMyTag">{{ t('contacts.details.createTag') }}</el-button>
      </div>
      <template #footer>
        <el-button @click="showMyTagModal = false">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="isSavingMyTags" @click="saveMyTagsFromModal">
          {{ t('common.save') }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter, useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { getAddress } from 'ethers';
import contactsService from '@/services/contactsService.js';
import messagesService from '@/services/messagesService.js';
import { getConversationByUserId, getMessagesByConversationId } from '@/services/messagesService.js';
import { usePermissions } from '@/composables/usePermissions';
import { useContactDetailsContext } from '@/composables/useContactDetails';
import { useAuthContext } from '@/composables/useAuth';
import tablesService from '@/services/tablesService';
import { useTagsWebSocket } from '@/composables/useTagsWebSocket';
import { getClientTagsTableMeta, loadClientTagsList, resolveClientTagsTableId } from '@/utils/clientTagsTable';
import { stripAutoEnrichMarkers } from '@/utils/helpers';
import { getPrivacyDocsUrl } from '@/constants/publishedDocs';
import EmailConnect from '@/components/identity/EmailConnect.vue';
import TelegramConnect from '@/components/identity/TelegramConnect.vue';
import api from '@/api/axios';

const { t } = useI18n();
const router = useRouter();
const { canEditContacts, canEditPersonalContactFields, canEditSharedContactProfile, canDeleteData, canManageTags, canBlockUsers } = usePermissions();
const { contact, userId, isCreateMode, reloadContact } = useContactDetailsContext();
const { userId: authUserId, disconnect, checkAuth, telegramId: authTelegramId } = useAuthContext();

const privacyDocsUrl = getPrivacyDocsUrl();
const consentBusy = ref(null);

const isOwnProfile = computed(() => {
  const cid = contact.value?.id;
  const aid = authUserId.value;
  if (cid == null || aid == null) return false;
  return String(cid) === String(aid);
});

const serviceSectionOpen = ref(false);

const showNotesSection = computed(() => {
  if (isCreateMode.value) return false;
  const isGuestContact = String(contact.value?.id ?? '').startsWith('guest_');
  return canEditPersonalContactFields.value || canEditSharedContactProfile.value || !isGuestContact;
});

const showOwnEmailVerify = ref(false);
const showOwnTelegramVerify = ref(false);
const ownTgBotLink = ref('');
const ownTgError = ref('');
const ownTgLoading = ref(false);
let ownTgPollTimer = null;
let ownTgTimeoutTimer = null;
const ownTgHadBefore = ref(false);

/** Снимать включённую галочку: редактор или сам пользователь на своём профиле */
const canRevokeConsent = computed(() => canDeleteData.value || isOwnProfile.value);
const lastMessageDate = ref(null);
const editableName = ref('');
const draftEmail = ref('');
const draftPhone = ref('');
const draftTelegram = ref('');
const draftWallet = ref('');
const emailRows = ref([]);
const phoneRows = ref([]);
const websiteRows = ref([]);
const identityBusy = ref(false);
const notifyEmailBusy = ref(false);

async function toggleNotifyMessagesEmail(enabled) {
  if (!contact.value) return;
  notifyEmailBusy.value = true;
  try {
    await contactsService.setNotifyMessagesEmail(enabled);
    contact.value.notify_messages_email = enabled;
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('common.unknownError'));
  } finally {
    notifyEmailBusy.value = false;
  }
}
const primaryEmailHistory = ref([]);
let identityRowSeq = 0;
const draftComment = ref('');
const isSavingCreate = ref(false);
const isSavingName = ref(false);
const isSavingIdentity = ref(null);
const isSavingLangs = ref(false);
const isSavingExtras = ref(false);
const isUploadingFile = ref(false);
const userTags = ref([]);
const allTags = ref([]);
const selectedTags = ref([]);
const showTagModal = ref(false);
const isSavingTags = ref(false);
const isSavingMyTags = ref(false);
const newTagName = ref('');
const newTagDescription = ref('');
const revealedFields = ref({});
const tagsTableId = ref(null);
const contactFiles = ref([]);

const { onTagsUpdate } = useTagsWebSocket();
let unsubscribeFromTags = null;

const allLanguages = computed(() => [
  { value: 'ru', label: t('common.languages.ru') },
  { value: 'en', label: t('common.languages.en') },
  { value: 'de', label: t('common.languages.de') },
  { value: 'fr', label: t('common.languages.fr') },
  { value: 'es', label: t('common.languages.es') },
  { value: 'zh', label: t('common.languages.zh') },
  { value: 'ar', label: t('common.languages.ar') },
  { value: 'pt', label: t('common.languages.pt') },
  { value: 'it', label: t('common.languages.it') },
  { value: 'ja', label: t('common.languages.ja') },
  { value: 'tr', label: t('common.languages.tr') },
  { value: 'pl', label: t('common.languages.pl') },
  { value: 'uk', label: t('common.languages.uk') },
  { value: 'other', label: t('common.languages.other') },
]);

const selectedLanguages = ref([]);
const langInput = ref('');
const showLangDropdown = ref(false);

const filteredLanguages = computed(() => {
  const input = langInput.value.toLowerCase();
  return allLanguages.value.filter(
    l => !selectedLanguages.value.includes(l.value) && l.label.toLowerCase().includes(input)
  );
});

function syncFormFromContact() {
  if (!contact.value) return;
  editableName.value = contact.value.name || '';
  draftEmail.value = contact.value.email || '';
  draftPhone.value = contact.value.phone || '';
  draftTelegram.value = contact.value.telegram || '';
  draftWallet.value = contact.value.wallet || '';
  emailRows.value = normalizeIdentityList(contact.value.emails, contact.value.email, 'email');
  phoneRows.value = normalizeIdentityList(contact.value.phones, contact.value.phone, 'phone');
  websiteRows.value = normalizeIdentityList(
    contact.value.websites,
    contact.value.website || contact.value.crm_link,
    'website'
  );
  draftComment.value = stripAutoEnrichMarkers(contact.value.crm_comment || '');
  contactFiles.value = Array.isArray(contact.value.crm_files) ? contact.value.crm_files : [];
  selectedLanguages.value = Array.isArray(contact.value.preferred_language)
    ? contact.value.preferred_language
    : (contact.value.preferred_language ? [contact.value.preferred_language] : []);
}

function normalizeIdentityList(list, primaryScalar, provider) {
  const rows = Array.isArray(list) ? list : [];
  if (rows.length) {
    return rows.map((r) => ({
      id: r.id,
      value: r.value || r.provider_id || '',
      label: r.label || '',
      is_primary: Boolean(r.is_primary),
      _origValue: r.value || r.provider_id || '',
      _origLabel: r.label || '',
      _key: `id-${r.id}`
    }));
  }
  if (primaryScalar) {
    return [{
      id: null,
      value: primaryScalar,
      label: '',
      is_primary: true,
      _origValue: primaryScalar,
      _origLabel: '',
      _key: `legacy-${provider}`
    }];
  }
  return [];
}

function applyIdentityPayload(data) {
  if (!data || !contact.value) return;
  if (data.emails) contact.value.emails = data.emails;
  if (data.phones) contact.value.phones = data.phones;
  if (data.websites) contact.value.websites = data.websites;
  if (data.email !== undefined) contact.value.email = data.email;
  if (data.phone !== undefined) contact.value.phone = data.phone;
  if (data.website !== undefined) {
    contact.value.website = data.website;
    contact.value.crm_link = data.website;
  }
  emailRows.value = normalizeIdentityList(data.emails || contact.value.emails, data.email ?? contact.value.email, 'email');
  phoneRows.value = normalizeIdentityList(data.phones || contact.value.phones, data.phone ?? contact.value.phone, 'phone');
  websiteRows.value = normalizeIdentityList(
    data.websites || contact.value.websites,
    data.website ?? contact.value.website ?? contact.value.crm_link,
    'website'
  );
}

async function addIdentityRow(provider) {
  if (!canEditSharedContactProfile.value || isCreateMode.value || !contact.value?.id) return;
  identityBusy.value = true;
  try {
    const placeholder = provider === 'email' ? `new${Date.now()}@example.invalid` : `+1000000${Date.now() % 100000}`;
    // Better UX: add local empty row, persist on blur when value filled
    const rows = provider === 'email' ? emailRows : provider === 'phone' ? phoneRows : websiteRows;
    rows.value.push({
      id: null,
      value: '',
      label: '',
      is_primary: rows.value.length === 0,
      _origValue: '',
      _origLabel: '',
      _key: `new-${++identityRowSeq}`,
      _isNew: true
    });
  } finally {
    identityBusy.value = false;
  }
}

async function persistIdentityRow(row, provider) {
  if (!canEditSharedContactProfile.value || isCreateMode.value || !contact.value?.id || !row) return;
  const value = String(row.value || '').trim();
  const label = String(row.label || '').trim();
  if (!value) {
    if (row.id) {
      await removeIdentityRow(row, provider);
    }
    return;
  }
  if (!row._isNew && row.id && value === row._origValue && label === row._origLabel) {
    return;
  }
  if (isOwnProfile.value && provider === 'email') {
    if (row._isNew || (row.id && value !== row._origValue)) {
      ElMessageBox.alert(
        t('contacts.details.selfEmailVerifyRequired'),
        t('common.error'),
        { type: 'warning' }
      );
      syncFormFromContact();
      return;
    }
  }
  identityBusy.value = true;
  try {
    let data;
    if (row.id) {
      data = await contactsService.updateContactIdentity(contact.value.id, row.id, {
        value,
        label,
        is_primary: row.is_primary || undefined
      });
    } else {
      data = await contactsService.addContactIdentity(contact.value.id, {
        provider,
        value,
        label,
        is_primary: Boolean(row.is_primary) || (
          provider === 'email' ? emailRows.value.length <= 1
            : provider === 'phone' ? phoneRows.value.length <= 1
              : websiteRows.value.length <= 1
        )
      });
    }
    applyIdentityPayload(data);
    await reloadContact();
    await loadPrimaryEmailHistory();
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.details.identitySaveError', {
        error: e?.response?.data?.error || e?.message || e,
      }),
      t('common.error'),
      { type: 'error' }
    );
    syncFormFromContact();
  } finally {
    identityBusy.value = false;
  }
}

async function setPrimaryIdentity(row, provider) {
  if (!row?.id || !contact.value?.id) {
    row.is_primary = true;
    return;
  }
  identityBusy.value = true;
  try {
    const data = await contactsService.updateContactIdentity(contact.value.id, row.id, {
      is_primary: true
    });
    applyIdentityPayload(data);
    await reloadContact();
    await loadPrimaryEmailHistory();
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.details.identitySaveError', {
        error: e?.response?.data?.error || e?.message || e,
      }),
      t('common.error'),
      { type: 'error' }
    );
    syncFormFromContact();
  } finally {
    identityBusy.value = false;
  }
}

async function setOwnPrimaryEmail(row) {
  if (!row?.id || row.is_primary) return;
  identityBusy.value = true;
  try {
    await contactsService.requestOwnPrimaryEmailCode(row.id);
    const { value: code } = await ElMessageBox.prompt(
      t('contacts.details.selfPrimaryCodePrompt', { email: row.value }),
      t('contacts.details.selfPrimaryCodeTitle'),
      {
        inputPattern: /^\s*\d{6}\s*$/,
        inputErrorMessage: t('contacts.details.selfPrimaryCodeInvalid'),
      }
    );
    const data = await contactsService.verifyOwnPrimaryEmail(String(code).trim());
    applyIdentityPayload(data);
    await checkAuth();
    await reloadContact();
    ElMessage.success(t('contacts.details.selfPrimaryChanged'));
  } catch (e) {
    syncFormFromContact();
    if (e === 'cancel' || e === 'close') return;
    ElMessageBox.alert(
      t('contacts.details.identitySaveError', {
        error: e?.response?.data?.error || e?.message || e,
      }),
      t('common.error'),
      { type: 'error' }
    );
  } finally {
    identityBusy.value = false;
  }
}

async function loadPrimaryEmailHistory() {
  primaryEmailHistory.value = [];
  const id = contact.value?.id;
  if (!canEditSharedContactProfile.value || !id || String(id).startsWith('guest_')) return;
  try {
    const data = await contactsService.getIdentityChanges(id);
    primaryEmailHistory.value = Array.isArray(data?.items) ? data.items : [];
  } catch {
    primaryEmailHistory.value = [];
  }
}

function formatHistoryDate(value) {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : '';
}

async function removeIdentityRow(row, provider) {
  if (!contact.value?.id) return;
  if (!row.id) {
    const rows = provider === 'email' ? emailRows : provider === 'phone' ? phoneRows : websiteRows;
    rows.value = rows.value.filter((r) => r !== row);
    return;
  }
  identityBusy.value = true;
  try {
    const data = await contactsService.deleteContactIdentity(contact.value.id, row.id);
    applyIdentityPayload(data);
    await reloadContact();
    await loadPrimaryEmailHistory();
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.details.identitySaveError', {
        error: e?.response?.data?.error || e?.message || e,
      }),
      t('common.error'),
      { type: 'error' }
    );
  } finally {
    identityBusy.value = false;
  }
}

function isFieldRevealed(field) {
  return Boolean(revealedFields.value[field]);
}

function toggleFieldReveal(field) {
  if (revealedFields.value[field]) {
    const next = { ...revealedFields.value };
    delete next[field];
    revealedFields.value = next;
    return;
  }
  revealedFields.value = { ...revealedFields.value, [field]: true };
}

function getCompactMask(field, value) {
  if (field === 'email') return '•••@•••';
  if (field === 'telegram') return String(value).startsWith('@') ? '@•••' : '•••';
  if (field === 'wallet') return String(value).startsWith('0x') ? '0x•••' : '•••';
  return '••••';
}

function getPersonalFieldDisplay(field, value) {
  if (!value || value === '-') return '-';
  if (isFieldRevealed(field)) return value;
  return getCompactMask(field, value);
}

function getFieldTitle(field, value) {
  if (!value || value === '-') return '';
  return isFieldRevealed(field) ? t('contacts.clickToHide') : t('contacts.clickToReveal');
}

function getLanguageLabel(val) {
  const found = allLanguages.value.find(l => l.value === val);
  return found ? found.label : val;
}

function formatDate(date) {
  if (!date) return '-';
  return new Date(date).toLocaleString();
}

async function loadLastMessageDate() {
  if (!contact.value?.id) {
    lastMessageDate.value = null;
    return;
  }

  if (String(contact.value.id).startsWith('guest_')) {
    lastMessageDate.value = null;
    return;
  }

  try {
    const convData = await getConversationByUserId(contact.value.id);
    const convId = convData?.conversations?.[0]?.id || convData?.id || null;
    if (!convId) {
      lastMessageDate.value = null;
      return;
    }

    const response = await getMessagesByConversationId(convId, { limit: 1, offset: 0 });
    const msgs = response?.messages || [];
    lastMessageDate.value = msgs.length ? msgs[msgs.length - 1].created_at : null;
  } catch {
    lastMessageDate.value = null;
  }
}

async function ensureTagsTable() {
  const tagsMeta = getClientTagsTableMeta();
  let tableId = await resolveClientTagsTableId();
  let tagsTable = tableId ? { id: tableId } : null;

  if (!tagsTable) {
    tagsTable = await tablesService.createTable({
      name: tagsMeta.name,
      description: tagsMeta.description,
      isRagSourceId: 2,
    });

    await Promise.all([
      tablesService.addColumn(tagsTable.id, { name: tagsMeta.columnName, type: 'text' }),
      tablesService.addColumn(tagsTable.id, { name: tagsMeta.columnDescription, type: 'text' }),
    ]);
  } else {
    const table = await tablesService.getTable(tagsTable.id);
    const hasName = table.columns.some(col => col.name === tagsMeta.columnName);
    const hasDesc = table.columns.some(col => col.name === tagsMeta.columnDescription);
    const addColumnPromises = [];
    if (!hasName) addColumnPromises.push(tablesService.addColumn(tagsTable.id, { name: tagsMeta.columnName, type: 'text' }));
    if (!hasDesc) addColumnPromises.push(tablesService.addColumn(tagsTable.id, { name: tagsMeta.columnDescription, type: 'text' }));
    if (addColumnPromises.length > 0) {
      await Promise.all(addColumnPromises);
    }
  }

  tagsTableId.value = tagsTable.id;
  return tagsTable.id;
}

async function loadAllTags() {
  await ensureTagsTable();
  allTags.value = await loadClientTagsList();
}

async function openTagModal() {
  if (!canManageTags.value) return;
  selectedTags.value = userTags.value.map(t => t.id);
  showTagModal.value = true;
  await loadAllTags();
}

function addLanguage(lang) {
  if (!canEditSharedContactProfile.value) return;
  if (!selectedLanguages.value.includes(lang)) {
    selectedLanguages.value.push(lang);
    if (!isCreateMode.value) {
      saveLanguages();
    }
  }
  langInput.value = '';
  showLangDropdown.value = false;
}

function addLanguageFromInput() {
  if (!canEditSharedContactProfile.value) return;
  const found = filteredLanguages.value[0];
  if (found) addLanguage(found.value);
}

function removeLanguage(lang) {
  if (!canEditSharedContactProfile.value) return;
  selectedLanguages.value = selectedLanguages.value.filter(l => l !== lang);
  if (!isCreateMode.value) {
    saveLanguages();
  }
}

function saveLanguages() {
  if (!canEditSharedContactProfile.value || isCreateMode.value) return;
  isSavingLangs.value = true;
  contactsService.updateContact(contact.value.id, { language: selectedLanguages.value })
    .then(() => reloadContact())
    .finally(() => { isSavingLangs.value = false; });
}

async function saveContactExtras() {
  if (!canEditPersonalContactFields.value || isCreateMode.value || !contact.value?.id) return;
  if (String(contact.value.id).startsWith('guest_')) return;
  if (isSavingExtras.value) return;

  // Сайты правятся через identities (websiteRows); здесь только комментарий
  if (draftComment.value === stripAutoEnrichMarkers(contact.value.crm_comment || '')) {
    return;
  }

  isSavingExtras.value = true;
  try {
    await contactsService.updateContact(contact.value.id, {
      comment: draftComment.value
    });
    await reloadContact();
  } catch (e) {
    ElMessageBox.alert(
      e?.response?.data?.error || e?.message || t('common.unknownError'),
      t('common.error'),
      { type: 'error' }
    );
    syncFormFromContact();
  } finally {
    isSavingExtras.value = false;
  }
}

async function onContactFileSelected(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !contact.value?.id || isCreateMode.value) return;
  isUploadingFile.value = true;
  try {
    await contactsService.uploadContactFile(contact.value.id, file);
    await reloadContact();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.fileUploadError'));
  } finally {
    isUploadingFile.value = false;
  }
}

async function removeContactFile(fileId) {
  if (!contact.value?.id) return;
  try {
    await contactsService.deleteContactFile(contact.value.id, fileId);
    await reloadContact();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || t('contacts.fileDeleteError'));
  }
}

function normalizeIdentityDraft(field, value) {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';

  if (field === 'telegram') {
    return trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
  }

  if (field === 'wallet') {
    try {
      return getAddress(trimmed).toLowerCase();
    } catch {
      return trimmed.toLowerCase();
    }
  }

  return trimmed.toLowerCase();
}

function getDraftIdentityValue(field) {
  if (field === 'email') return draftEmail.value;
  if (field === 'telegram') return draftTelegram.value;
  return draftWallet.value;
}

function hasAtLeastOneIdentifier({ email, phone, telegram, wallet }) {
  return Boolean(email?.trim() || phone?.trim() || telegram?.trim() || wallet?.trim());
}

async function saveIdentityField(field) {
  if (!canEditSharedContactProfile.value || isCreateMode.value || !contact.value?.id) return;
  if (isSavingIdentity.value) return;

  if (isOwnProfile.value && (field === 'email' || field === 'telegram')) {
    ElMessageBox.alert(
      field === 'email'
        ? t('contacts.details.selfEmailVerifyRequired')
        : t('contacts.details.selfTelegramVerifyRequired'),
      t('common.error'),
      { type: 'warning' }
    );
    syncFormFromContact();
    return;
  }

  const draftValue = getDraftIdentityValue(field);
  const currentValue = contact.value[field] || '';

  if (normalizeIdentityDraft(field, draftValue) === normalizeIdentityDraft(field, currentValue)) {
    return;
  }

  const nextValues = {
    email: field === 'email' ? draftValue : (contact.value.email || ''),
    phone: contact.value.phone || '',
    telegram: field === 'telegram' ? draftValue : (contact.value.telegram || ''),
    wallet: field === 'wallet' ? draftValue : (contact.value.wallet || ''),
  };

  if (!hasAtLeastOneIdentifier(nextValues)) {
    ElMessageBox.alert(
      t('contacts.details.identifierRequired'),
      t('common.error'),
      { type: 'warning' }
    );
    syncFormFromContact();
    return;
  }

  isSavingIdentity.value = field;
  try {
    await contactsService.updateContact(contact.value.id, {
      [field]: draftValue.trim() || null,
    });
    await reloadContact();
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.details.identitySaveError', {
        error: e?.response?.data?.error || e?.message || e,
      }),
      t('common.error'),
      { type: 'error' }
    );
    syncFormFromContact();
  } finally {
    isSavingIdentity.value = null;
  }
}

function saveName() {
  if (isCreateMode.value || editableName.value === contact.value.name) return;
  isSavingName.value = true;
  contactsService.updateContact(contact.value.id, { name: editableName.value })
    .then(() => reloadContact())
    .finally(() => { isSavingName.value = false; });
}

async function saveNewContact() {
  const email = draftEmail.value.trim();
  const phone = draftPhone.value.trim();
  const telegram = draftTelegram.value.trim();
  const wallet = draftWallet.value.trim();

  if (!email && !phone && !telegram && !wallet) {
    ElMessageBox.alert(
      t('contacts.create.identifierRequired'),
      t('common.error'),
      { type: 'warning' }
    );
    return;
  }

  isSavingCreate.value = true;
  try {
    const result = await contactsService.createContact({
      name: editableName.value.trim(),
      email: email || undefined,
      phone: phone || undefined,
      telegram: telegram || undefined,
      wallet: wallet || undefined,
      language: selectedLanguages.value,
    });

    if (result?.success && result.contact?.id) {
      router.push({ name: 'contact-profile', params: { id: result.contact.id } });
      return;
    }

    throw new Error(result?.error || t('common.unknownError'));
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.create.error', { error: e?.response?.data?.error || e?.message || e }),
      t('common.error'),
      { type: 'error' }
    );
  } finally {
    isSavingCreate.value = false;
  }
}

function cancelCreate() {
  router.push({ name: 'contacts-list' });
}

async function deleteMessagesHistory() {
  if (!contact.value?.id) return;

  try {
    const confirmed = await ElMessageBox.confirm(
      t('contacts.details.confirmDeleteHistory'),
      t('contacts.details.confirmDeleteHistoryTitle'),
      {
        confirmButtonText: t('common.delete'),
        cancelButtonText: t('common.cancel'),
        type: 'warning',
      }
    );

    if (confirmed) {
      const result = await messagesService.deleteMessagesHistory(contact.value.id);
      if (result.success) {
        ElMessageBox.alert(
          t('contacts.details.historyDeleted', { messages: result.deletedMessages, conversations: result.deletedConversations }),
          t('common.success'),
          { type: 'success' }
        );
        await loadLastMessageDate();
      } else {
        throw new Error(t('contacts.details.failedDeleteHistory'));
      }
    }
  } catch (e) {
    if (e !== 'cancel') {
      ElMessageBox.alert(
        t('contacts.details.deleteHistoryError', { error: e?.response?.data?.error || e?.message || e }),
        t('common.error'),
        { type: 'error' }
      );
    }
  }
}

function deleteContact() {
  router.push({ name: 'contact-delete-confirm', params: { id: contact.value.id } });
}

async function unlinkFromMyList() {
  if (!contact.value?.id || isOwnProfile.value) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.details.unlinkConfirm'),
      t('contacts.details.unlinkFromList'),
      {
        type: 'warning',
        confirmButtonText: t('contacts.details.unlinkFromList'),
        cancelButtonText: t('common.cancel'),
      }
    );
    await contactsService.unlinkContact(contact.value.id);
    ElMessage.success(t('contacts.details.unlinkSuccess'));
    router.push({ name: 'contacts-list' });
  } catch (e) {
    if (e === 'cancel' || e === 'close') return;
    ElMessage.error(
      t('contacts.details.unlinkError', { error: e?.response?.data?.error || e?.message || e })
    );
  }
}

function identityPresent(provider) {
  if (provider === 'email') {
    return emailRows.value.some((r) => String(r.value || '').trim()) || Boolean(contact.value?.email);
  }
  if (provider === 'phone') {
    return phoneRows.value.some((r) => String(r.value || '').trim()) || Boolean(contact.value?.phone);
  }
  const c = contact.value;
  if (!c) return false;
  const v = c[provider];
  return !!(v && String(v).trim());
}

function consentGranted(provider) {
  const by = contact.value?.consents?.byProvider?.[provider];
  return Boolean(by?.hasGranted);
}

function countContactIdentities() {
  return ['email', 'phone', 'telegram', 'wallet'].filter((p) => identityPresent(p)).length;
}

async function onConsentToggle(provider, event) {
  const checked = event?.target?.checked;
  if (checked || !consentGranted(provider)) {
    // согласие ставится в продукте; без granted снятие недоступно
    event.target.checked = consentGranted(provider);
    return;
  }
  if (!canRevokeConsent.value || !contact.value?.id) {
    event.target.checked = true;
    return;
  }

  const last = countContactIdentities() <= 1;
  try {
    await ElMessageBox.confirm(
      last
        ? t('contacts.details.revokeLastIdentityConfirm')
        : t('contacts.details.revokeIdentityConfirm', { provider: t(`contacts.details.${provider}`) }),
      t('contacts.details.revokeIdentityTitle'),
      {
        type: 'warning',
        confirmButtonText: t('common.delete'),
        cancelButtonText: t('common.cancel'),
      }
    );
  } catch {
    event.target.checked = true;
    return;
  }

  consentBusy.value = provider;
  try {
    const result = await contactsService.revokeIdentityConsent(contact.value.id, provider);
    if (result?.deletedUser) {
      ElMessage.success(t('contacts.details.profileDeletedViaConsent'));
      if (isOwnProfile.value) {
        try { await disconnect(); } catch (_) { /* ignore */ }
        router.push({ name: 'home' });
      } else {
        router.push({ name: 'contacts-list' });
      }
      return;
    }
    await reloadContact();
    ElMessage.success(t('contacts.details.identityRevoked'));
  } catch (e) {
    event.target.checked = true;
    ElMessage.error(e?.response?.data?.error || e?.message || t('contacts.details.revokeIdentityError'));
  } finally {
    consentBusy.value = null;
  }
}

function showBlockStatusMessage(msg, type = 'info') {
  ElMessageBox.alert(msg, t('contacts.details.blockStatusTitle'), { type });
}

async function blockUser() {
  if (!contact.value) return;
  try {
    await contactsService.blockContact(contact.value.id);
    contact.value.is_blocked = true;
    showBlockStatusMessage(t('contacts.details.blockSuccess'), 'success');
  } catch {
    showBlockStatusMessage(t('contacts.details.blockError'), 'error');
  }
}

async function unblockUser() {
  if (!contact.value) return;
  try {
    await contactsService.unblockContact(contact.value.id);
    contact.value.is_blocked = false;
    showBlockStatusMessage(t('contacts.details.unblockSuccess'), 'success');
  } catch {
    showBlockStatusMessage(t('contacts.details.unblockError'), 'error');
  }
}

async function createTag() {
  if (!canManageTags.value || !newTagName.value) return;

  const tableId = await ensureTagsTable();
  const table = await tablesService.getTable(tableId);
  const nameCol = table.columns[0];
  const descCol = table.columns[1];
  const newRow = await tablesService.addRow(tableId);

  if (!newRow?.id) {
    alert(t('contacts.details.tagRowError'));
    return;
  }

  await tablesService.saveCell({
    table_id: tableId,
    row_id: newRow.id,
    column_id: nameCol.id,
    value: newTagName.value,
  });

  if (descCol && newTagDescription.value) {
    await tablesService.saveCell({
      table_id: tableId,
      row_id: newRow.id,
      column_id: descCol.id,
      value: newTagDescription.value,
    });
  }

  await loadAllTags();
  if (!selectedTags.value.includes(newRow.id)) {
    selectedTags.value = [...selectedTags.value, newRow.id];
  }
  newTagName.value = '';
  newTagDescription.value = '';
}

const myUserTags = ref([]);
const showMyTagModal = ref(false);
const myAllTags = ref([]);
const mySelectedTags = ref([]);
const myNewTagName = ref('');
const myNewTagDescription = ref('');

async function loadMyAllTags() {
  const data = await contactsService.getMyTagsDictionary();
  myAllTags.value = Array.isArray(data?.tags) ? data.tags : [];
}

function openMyTagModal() {
  if (!canEditPersonalContactFields.value) return;
  showMyTagModal.value = true;
  mySelectedTags.value = myUserTags.value.map(t => t.id);
  loadMyAllTags();
}

async function loadMyUserTags() {
  if (!contact.value?.id || canEditSharedContactProfile.value) {
    myUserTags.value = [];
    return;
  }
  if (String(contact.value.id).startsWith('guest_')) {
    myUserTags.value = [];
    return;
  }
  const tagIds = await contactsService.getMyContactTags(contact.value.id);
  if (!Array.isArray(tagIds) || !tagIds.length) {
    myUserTags.value = [];
    return;
  }
  await loadMyAllTags();
  myUserTags.value = myAllTags.value.filter(tag => tagIds.includes(tag.id));
}

async function saveMyTagsFromModal() {
  if (!canEditPersonalContactFields.value || !contact.value?.id || isSavingMyTags.value) return;
  isSavingMyTags.value = true;
  try {
    await contactsService.setMyContactTags(contact.value.id, mySelectedTags.value || []);
    await loadMyUserTags();
    showMyTagModal.value = false;
    ElMessage.success(t('contacts.details.tagsAdded'));
  } catch (e) {
    ElMessage.error(
      t('contacts.details.tagsAddError', { error: e?.response?.data?.error || e?.message || e })
    );
  } finally {
    isSavingMyTags.value = false;
  }
}

async function removeMyUserTag(tagId) {
  if (!canEditPersonalContactFields.value || !contact.value?.id) return;
  try {
    await contactsService.removeMyTagFromContact(contact.value.id, tagId);
    await loadMyUserTags();
    ElMessageBox.alert(t('contacts.details.tagRemoved'), t('common.success'), { type: 'success' });
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.details.tagRemoveError', { error: e?.response?.data?.error || e?.message || e }),
      t('common.error'),
      { type: 'error' }
    );
  }
}

async function createMyTag() {
  if (!myNewTagName.value?.trim()) return;
  try {
    const tag = await contactsService.createMyTag({
      name: myNewTagName.value.trim(),
      description: myNewTagDescription.value || '',
    });
    await loadMyAllTags();
    if (tag?.id && !mySelectedTags.value.includes(tag.id)) {
      mySelectedTags.value = [...mySelectedTags.value, tag.id];
    }
    myNewTagName.value = '';
    myNewTagDescription.value = '';
  } catch (e) {
    ElMessage.error(
      t('contacts.details.tagsAddError', { error: e?.response?.data?.error || e?.message || e })
    );
  }
}

async function loadUserTags() {
  if (!contact.value?.id) {
    userTags.value = [];
    return;
  }

  const tagIds = await contactsService.getContactTags(contact.value.id);
  if (!Array.isArray(tagIds) || tagIds.length === 0) {
    userTags.value = [];
    return;
  }

  await loadAllTags();
  userTags.value = allTags.value.filter(tag => tagIds.includes(tag.id));
}

async function saveCrmTagsFromModal() {
  if (!canManageTags.value || !contact.value?.id || isSavingTags.value) return;

  isSavingTags.value = true;
  try {
    await contactsService.addTagsToContact(contact.value.id, selectedTags.value || []);
    await loadUserTags();
    showTagModal.value = false;
    ElMessage.success(t('contacts.details.tagsAdded'));
  } catch (e) {
    ElMessage.error(
      t('contacts.details.tagsAddError', { error: e?.response?.data?.error || e?.message || e })
    );
  } finally {
    isSavingTags.value = false;
  }
}

async function removeUserTag(tagId) {
  if (!canManageTags.value || !contact.value?.id) return;

  try {
    await contactsService.removeTagFromContact(contact.value.id, tagId);
    await loadUserTags();
    ElMessageBox.alert(t('contacts.details.tagRemoved'), t('common.success'), { type: 'success' });
  } catch (e) {
    ElMessageBox.alert(
      t('contacts.details.tagRemoveError', { error: e?.response?.data?.error || e?.message || e }),
      t('common.error'),
      { type: 'error' }
    );
  }
}

async function loadProfileData() {
  syncFormFromContact();
  if (isCreateMode.value) return;
  await Promise.all([
    canEditSharedContactProfile.value ? loadUserTags() : loadMyUserTags(),
    loadLastMessageDate(),
    loadPrimaryEmailHistory()
  ]);
}

onMounted(async () => {
  await loadProfileData();
  unsubscribeFromTags = onTagsUpdate(async () => {
    await loadAllTags();
    await loadUserTags();
  });
});

function clearOwnTelegramPoll() {
  if (ownTgPollTimer) {
    clearInterval(ownTgPollTimer);
    ownTgPollTimer = null;
  }
  if (ownTgTimeoutTimer) {
    clearTimeout(ownTgTimeoutTimer);
    ownTgTimeoutTimer = null;
  }
}

async function onOwnEmailLinked() {
  showOwnEmailVerify.value = false;
  await checkAuth();
  await reloadContact();
  ElMessage.success(t('contacts.details.selfEmailLinked'));
}

function cancelOwnTelegramLink() {
  clearOwnTelegramPoll();
  showOwnTelegramVerify.value = false;
  ownTgBotLink.value = '';
  ownTgError.value = '';
  ownTgLoading.value = false;
}

async function requestOwnTelegramLink() {
  if (ownTgLoading.value) return;
  ownTgLoading.value = true;
  ownTgError.value = '';
  ownTgBotLink.value = '';
  ownTgHadBefore.value = Boolean(authTelegramId.value || contact.value?.telegram);
  try {
    const response = await api.post('/auth/telegram/init', { privacyAccepted: true });
    if (response.data?.success && response.data.botLink) {
      ownTgBotLink.value = response.data.botLink;
      clearOwnTelegramPoll();
      ownTgTimeoutTimer = setTimeout(() => {
        ownTgError.value = t('auth.flow.telegramTimeout');
        clearOwnTelegramPoll();
      }, 5 * 60 * 1000);
      ownTgPollTimer = setInterval(async () => {
        try {
          await checkAuth();
          const linkedNow = Boolean(authTelegramId.value);
          if (linkedNow && !ownTgHadBefore.value) {
            clearOwnTelegramPoll();
            showOwnTelegramVerify.value = false;
            ownTgBotLink.value = '';
            await reloadContact();
            ElMessage.success(t('contacts.details.selfTelegramLinked'));
          } else if (linkedNow && ownTgHadBefore.value) {
            // смена/повторная привязка — обновляем карточку
            clearOwnTelegramPoll();
            showOwnTelegramVerify.value = false;
            ownTgBotLink.value = '';
            await reloadContact();
            ElMessage.success(t('contacts.details.selfTelegramLinked'));
          }
        } catch {
          /* poll best-effort */
        }
      }, 2000);
    } else {
      ownTgError.value = response.data?.error || t('auth.flow.telegramInitFailed');
    }
  } catch (error) {
    ownTgError.value = error?.response?.data?.error || t('auth.flow.telegramInitError');
  } finally {
    ownTgLoading.value = false;
  }
}

onUnmounted(() => {
  clearOwnTelegramPoll();
  if (unsubscribeFromTags) {
    unsubscribeFromTags();
  }
});

watch(userId, () => {
  revealedFields.value = {};
  loadProfileData();
});

watch(contact, () => {
  syncFormFromContact();
}, { deep: true });
</script>

<style scoped>
.contact-profile {
  width: 100%;
}

.info-card {
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  background: var(--color-white);
  box-shadow: var(--shadow-sm);
  padding: var(--spacing-lg);
  overflow: hidden;
}

.contact-actions {
  display: grid;
  grid-template-columns: minmax(140px, 200px) 1fr;
  gap: 12px 20px;
  margin-top: 4px;
  padding-top: 12px;
}

.contact-actions__buttons {
  grid-column: 2;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-start;
}

.info-grid {
  display: flex;
  flex-direction: column;
}

.profile-section-title {
  margin: 28px 0 4px;
  padding-bottom: 8px;
  border-bottom: 2px solid var(--color-border);
  font-size: var(--font-size-lg);
  font-weight: 700;
  color: var(--color-dark);
}

.profile-section-title:first-child {
  margin-top: 0;
}

.profile-section-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: none;
  background: transparent;
  font: inherit;
  color: inherit;
  cursor: pointer;
}

.profile-section-toggle:hover {
  color: var(--color-primary-dark);
}

.profile-section-toggle__arrow {
  display: inline-block;
  transition: transform 0.15s ease;
}

.profile-section-toggle__arrow.is-open {
  transform: rotate(90deg);
}

.info-value--stack {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}

.identity-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.identity-line--readonly {
  gap: 10px;
}

.identity-primary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.85em;
  white-space: nowrap;
  cursor: pointer;
}

.identity-primary-badge {
  font-size: 0.75em;
  opacity: 0.7;
}

.identity-value {
  flex: 1 1 160px;
  min-width: 140px;
}

.identity-label {
  flex: 1 1 120px;
  min-width: 100px;
}

.identity-label-text {
  font-size: 0.9em;
  opacity: 0.75;
}

.identity-remove {
  border: none;
  background: transparent;
  font-size: 1.25rem;
  line-height: 1;
  cursor: pointer;
  color: var(--color-text-secondary, #666);
  padding: 0 4px;
}

.identity-remove-placeholder {
  display: inline-block;
  width: 1.25rem;
}

.notify-email-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: 0.9em;
  color: var(--color-text-secondary, #666);
  cursor: pointer;
}

.primary-history {
  font-size: 0.85em;
  color: var(--color-text-secondary, #666);
}

.primary-history summary {
  cursor: pointer;
}

.primary-history ul {
  margin: 6px 0 0;
  padding-left: 18px;
}

.primary-history-date {
  margin-right: 6px;
  opacity: 0.8;
}

.identity-add {
  align-self: flex-start;
  border: none;
  background: transparent;
  color: var(--color-primary, #2b6cb0);
  cursor: pointer;
  padding: 0;
  font-size: 0.9em;
}

.own-verify-panel {
  width: 100%;
  max-width: 420px;
  margin-top: 8px;
  padding: 12px;
  border: 1px solid var(--color-border, #e0e0e0);
  border-radius: var(--radius-md, 8px);
  background: var(--color-light, #f7f7f7);
  box-sizing: border-box;
}

.info-row {
  display: grid;
  grid-template-columns: minmax(140px, 200px) 1fr;
  gap: 12px 20px;
  align-items: start;
  padding: 10px 0;
  border-bottom: 1px solid var(--color-grey-light);
}

.info-row:last-child {
  border-bottom: none;
}

.info-label {
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--color-grey);
}

.info-value {
  font-size: var(--font-size-md);
  color: var(--color-dark);
  word-break: break-word;
}

.info-value--meta {
  color: var(--color-grey);
  font-size: var(--font-size-md);
}

.info-row--tags .info-value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.personal-field {
  cursor: pointer;
  color: var(--color-grey);
  display: inline-block;
  user-select: none;
}

.personal-field--revealed {
  color: var(--color-dark);
  user-select: text;
}

.personal-field:not(.personal-field--revealed):hover {
  color: var(--color-primary-dark);
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  border-radius: var(--radius-sm);
  padding: 0 4px;
  margin: 0 -4px;
}

.edit-input {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 6px 10px;
  font-size: var(--font-size-md);
  min-width: 160px;
  max-width: 420px;
  width: 100%;
}

.saving {
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  margin-left: 8px;
}

.block-user-value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.blocked-status {
  color: var(--color-danger);
  font-weight: 600;
}

.unblocked-status {
  color: var(--color-primary-dark);
  font-weight: 600;
}

.multi-select {
  position: relative;
  display: block;
  max-width: 420px;
}

.selected-langs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  min-height: 36px;
  background: var(--color-light);
  border-radius: var(--radius-md);
  padding: 4px 8px;
  border: 1px solid var(--color-border);
}

.lang-tag {
  background: color-mix(in srgb, var(--color-primary) 15%, white);
  color: var(--color-primary-dark);
  border-radius: var(--radius-sm);
  padding: 2px 8px;
  font-size: var(--font-size-sm);
  display: flex;
  align-items: center;
}

.remove-tag {
  margin-left: 4px;
  cursor: pointer;
  color: var(--color-grey);
  font-weight: bold;
}

.remove-tag:hover {
  color: var(--color-danger);
}

.lang-input {
  border: none;
  outline: none;
  background: transparent;
  font-size: var(--font-size-md);
  min-width: 80px;
  margin-left: 4px;
}

.lang-dropdown {
  position: absolute;
  left: 0;
  top: 100%;
  background: var(--color-white);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  z-index: 10;
  min-width: 180px;
  max-height: 180px;
  overflow-y: auto;
  margin-top: 2px;
  padding: 0;
  list-style: none;
}

.lang-dropdown li {
  padding: 7px 14px;
  cursor: pointer;
  font-size: var(--font-size-md);
}

.lang-dropdown li.selected {
  background: color-mix(in srgb, var(--color-primary) 12%, white);
  color: var(--color-primary-dark);
}

.lang-dropdown li:hover {
  background: var(--color-light);
}

.user-tag {
  display: inline-flex;
  align-items: center;
  background: color-mix(in srgb, var(--color-primary) 15%, white);
  color: var(--color-primary-dark);
  border-radius: var(--radius-md);
  padding: 2px 10px;
  font-size: var(--font-size-sm);
}

.tag-modal-select {
  width: 100%;
}

.tag-modal-hint {
  margin-top: 1em;
  color: var(--color-grey);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}

.tag-modal-tag-item {
  margin-right: 0.7em;
}

.tag-modal-create {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 1em;
}

.edit-textarea {
  width: 100%;
  min-height: 72px;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  resize: vertical;
  font: inherit;
}

.contact-files {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
}

.contact-files__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.contact-files__item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.contact-files__remove {
  border: none;
  background: transparent;
  color: var(--color-danger);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
}

.contact-files__upload {
  cursor: pointer;
  color: var(--color-primary);
}

.contact-files__input {
  display: none;
}

.info-value--with-consent {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
}

.consent-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.9em;
  color: var(--color-text-secondary, #6c757d);
  cursor: pointer;
  user-select: none;
}

.consent-check--readonly {
  opacity: 0.65;
  cursor: default;
}

.consent-check input {
  margin: 0;
}

.consent-policy-link {
  color: var(--color-primary);
  text-decoration: underline;
}

.consent-policy-hint {
  display: block;
  margin-top: 4px;
  font-size: 0.85em;
  color: var(--color-text-secondary, #6c757d);
}

@media (max-width: 768px) {
  .info-row,
  .contact-actions {
    grid-template-columns: 1fr;
    gap: 4px;
  }

  .contact-actions__buttons {
    grid-column: 1;
  }
}

/* TZ package C stack */
@media (max-width: 768px) {
  .form-row,
  .live-grid,
  .video-stage-split,
  [class*="-grid"],
  [class*="Grid"] {
    grid-template-columns: 1fr !important;
  }
  .row, .actions, .toolbar, .filters, .form-actions {
    flex-wrap: wrap;
  }
}
</style>
