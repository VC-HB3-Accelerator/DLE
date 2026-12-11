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
  <div ref="sectionRef" class="contacts-section">
    <el-form v-if="isEditorRole || usePersonalTags || demoMode" class="filters-form" label-position="top" @submit.prevent>
      <div class="filters-row filters-row--primary">
        <el-form-item :label="t('contacts.search')" class="filter-search">
          <el-input v-model="filterSearch" :placeholder="t('contacts.searchPlaceholder')" clearable @input="onSearchInput" />
        </el-form-item>
        <el-form-item :label="t('contacts.contactType')">
          <el-select v-model="filterContactType" :placeholder="t('common.all')" class="filter-field" @change="() => applyFilters(true)">
            <el-option :label="t('common.all')" value="all" />
            <el-option :label="t('contacts.email')" value="email" />
            <el-option :label="t('contacts.telegram')" value="telegram" />
            <el-option :label="t('contacts.wallet')" value="wallet" />
          </el-select>
        </el-form-item>
        <el-form-item class="filters-actions" :label="'\u00a0'">
          <div class="filters-actions-buttons">
            <el-button :type="showAdvancedFilters ? 'primary' : 'default'" plain @click="toggleAdvancedFilters">
              {{ showAdvancedFilters ? t('contacts.lessFilters') : t('contacts.moreFilters') }}
              <span v-if="hasAdvancedFilters && !showAdvancedFilters" class="filters-active-dot" />
            </el-button>
            <el-button @click="resetFilters">{{ t('common.resetFilters') }}</el-button>
          </div>
        </el-form-item>
      </div>

      <div v-if="showAdvancedFilters" class="filters-row filters-row--advanced">
        <el-form-item :label="t('contacts.createdDateFrom')">
          <el-date-picker v-model="filterCreatedDateFrom" type="date" :placeholder="t('contacts.createdDateFrom')" clearable class="filter-field" @change="() => applyFilters(true)" />
        </el-form-item>
        <el-form-item :label="t('contacts.createdDateTo')">
          <el-date-picker v-model="filterCreatedDateTo" type="date" :placeholder="t('contacts.createdDateTo')" clearable class="filter-field" @change="() => applyFilters(true)" />
        </el-form-item>
        <el-form-item :label="t('contacts.messageDateFrom')">
          <el-date-picker v-model="filterMessageDateFrom" type="date" :placeholder="t('contacts.messageDateFrom')" clearable class="filter-field" @change="() => applyFilters(true)" />
        </el-form-item>
        <el-form-item :label="t('contacts.messageDateTo')">
          <el-date-picker v-model="filterMessageDateTo" type="date" :placeholder="t('contacts.messageDateTo')" clearable class="filter-field" @change="() => applyFilters(true)" />
        </el-form-item>
        <el-form-item :label="t('contacts.newMessagesOnly')" class="filter-new-messages">
          <div class="filter-new-messages__group">
            <el-select
              v-model="filterNewMessages"
              :placeholder="t('common.no')"
              class="filter-field"
              @change="onNewMessagesFilterChange"
            >
              <el-option :label="t('common.no')" :value="''" />
              <el-option :label="t('contacts.newMessagesAllUnread')" value="yes" />
              <el-option :label="t('contacts.newMessagesLast24h')" value="24h" />
              <el-option :label="t('contacts.newMessagesOnDate')" value="date" />
            </el-select>
            <el-date-picker
              v-if="filterNewMessages === 'date'"
              v-model="filterNewMessagesDate"
              type="date"
              :placeholder="t('contacts.newMessagesDate')"
              clearable
              class="filter-field filter-new-messages__date"
              @change="() => applyFilters(true)"
            />
          </div>
        </el-form-item>
        <el-form-item v-if="isEditorRole || demoMode" :label="t('contacts.blocked')">
          <el-select v-model="filterBlocked" :placeholder="t('common.all')" class="filter-field" @change="() => applyFilters(true)">
            <el-option :label="t('common.all')" value="all" />
            <el-option :label="t('contacts.blockedOnly')" value="blocked" />
            <el-option :label="t('contacts.unblockedOnly')" value="unblocked" />
          </el-select>
        </el-form-item>
        <el-form-item :label="usePersonalTags ? t('contacts.myTags') : t('contacts.tags')" class="filter-tags">
          <el-select
            v-model="selectedTagIds"
            multiple
            filterable
            collapse-tags
            collapse-tags-tooltip
            :placeholder="availableTags.length ? t('contacts.selectTags') : t('contacts.noTagsAvailable')"
            :disabled="!availableTags.length"
            class="filter-field"
            @change="() => applyFilters(true)"
          >
            <el-option
              v-for="tag in availableTags"
              :key="tag.id"
              :label="tag.description ? `${tag.name} (${tag.description})` : tag.name"
              :value="tag.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="usePersonalTags ? t('contacts.excludeMyTags') : t('contacts.excludeTags')" class="filter-tags">
          <el-select
            v-model="excludedTagIds"
            multiple
            filterable
            collapse-tags
            collapse-tags-tooltip
            :placeholder="availableTags.length ? t('contacts.selectTags') : t('contacts.noTagsAvailable')"
            :disabled="!availableTags.length"
            class="filter-field"
            @change="() => applyFilters(true)"
          >
            <el-option
              v-for="tag in availableTags"
              :key="`exclude-${tag.id}`"
              :label="tag.description ? `${tag.name} (${tag.description})` : tag.name"
              :value="tag.id"
            />
          </el-select>
        </el-form-item>
      </div>
    </el-form>

    <div class="contacts-toolbar contacts-toolbar--primary">
      <div class="toolbar-group-actions">
        <el-dropdown
          v-if="canViewContacts || demoMode"
          :disabled="demoMode"
          trigger="click"
          @command="onCalendarFilterCommand"
        >
          <el-button :type="calendarPreset ? 'primary' : 'default'" :disabled="demoMode">
            {{ calendarFilterLabel }}
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="today">{{ t('contacts.crmCalendar.today') }}</el-dropdown-item>
              <el-dropdown-item command="week">{{ t('contacts.crmCalendar.week') }}</el-dropdown-item>
              <el-dropdown-item command="month">{{ t('contacts.crmCalendar.month') }}</el-dropdown-item>
              <el-dropdown-item command="date">{{ t('contacts.crmCalendar.onDate') }}</el-dropdown-item>
              <el-dropdown-item command="reset" :disabled="!calendarPreset">
                {{ t('contacts.crmCalendar.reset') }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-date-picker
          v-if="(canViewContacts || demoMode) && calendarPreset === 'date'"
          v-model="calendarFilterDate"
          type="date"
          :placeholder="t('contacts.crmCalendar.datePlaceholder')"
          clearable
          :disabled="demoMode"
          class="contacts-calendar-date"
          @change="onCalendarDateChange"
        />
        <el-button v-if="canChatWithAdmins || demoMode" :disabled="demoMode" @click="goToPersonalMessages">
          {{ t('contacts.personalMessages') }}
          <el-badge v-if="privateUnreadCount > 0" :value="privateUnreadCount" class="notification-badge" />
        </el-button>
        <el-button v-if="showInboundCallsButton" :disabled="demoMode" @click="goToInboundCalls">
          {{ t('inboundCalls.journal.button') }}
          <el-badge v-if="inboundUnseenCount > 0" :value="inboundUnseenCount" class="notification-badge" />
        </el-button>
        <el-button
          v-if="canBroadcast || demoMode"
          :disabled="demoMode || !canStartPublicBroadcast"
          @click="sendPublicMessage"
        >
          {{ t('contacts.publicMessage') }}
        </el-button>
        <el-button
          v-if="canChatWithAdmins || demoMode"
          :disabled="demoMode || !canStartPrivateMessage"
          @click="sendPrivateMessage"
        >
          {{ t('contacts.privateMessage') }}
        </el-button>
        <el-button
          v-if="showScheduleCallButton || demoMode"
          :disabled="demoMode || !canStartCall"
          @click="goToCallCalendar"
        >
          {{ t('contacts.callAction') }}
        </el-button>
        <el-button
          v-if="canEditContacts || demoMode"
          :disabled="demoMode"
          @click="goToCreateContact"
        >
          {{ t('contacts.addContact') }}
        </el-button>
        <el-button v-if="canImportContacts || demoMode" :disabled="demoMode" @click="goToImportContacts">
          {{ t('contacts.import') }}
        </el-button>
        <el-button
          v-if="demoMode || canDeleteData"
          type="danger"
          :disabled="demoMode || selectedCount < 1"
          @click="deleteSelected"
        >
          {{ t('contacts.delete') }}
        </el-button>
      </div>
    </div>

    <div
      v-if="demoMode || (selectedCount > 0 && hasBulkActions) || canCreateCrmEvent"
      class="contacts-toolbar contacts-toolbar--context"
    >
      <span class="selection-info">{{ t('common.selected', { count: selectedCount }) }}</span>
      <div class="toolbar-group-actions">
        <el-button
          v-if="demoMode || canCreateCrmEvent"
          :disabled="demoMode"
          @click="openCreateCrmEvent"
        >
          {{ t('contacts.crmCalendar.create') }}
        </el-button>
        <el-button
          v-if="demoMode || canManageTags || usePersonalTags"
          type="primary"
          :disabled="demoMode"
          @click="openBulkTagsDialog"
        >
          {{ t('contacts.manageTags') }}
        </el-button>
        <el-button
          v-if="demoMode || canBroadcast"
          :disabled="demoMode || !canStartPublicBroadcast"
          @click="goToBroadcastPage"
        >
          {{ t('contacts.broadcast.button') }}
        </el-button>
        <el-button
          v-if="demoMode || canBroadcast"
          :disabled="demoMode"
          @click="goToBroadcastHistoryPage"
        >
          {{ t('contacts.broadcast.nav.history') }}
        </el-button>
        <el-button v-if="demoMode || canEditContacts" :disabled="demoMode" @click="goToSiteParserPage">
          {{ t('contacts.parser.button') }}
        </el-button>
        <el-button v-if="demoMode || canEditContacts" :disabled="demoMode" @click="goToParserRunsPage">
          {{ t('contacts.parser.reportButton') }}
        </el-button>
        <el-button v-if="demoMode || canDeleteMessages" type="danger" plain :disabled="demoMode" @click="deleteMessagesSelected">
          {{ t('contacts.deleteMessages') }}
        </el-button>
      </div>
    </div>

    <div class="contacts-pagination">
      <div class="contacts-pagination__size">
        <span class="contacts-pagination__label">{{ t('common.perPage') }}</span>
        <el-select
          v-model="pageSize"
          :disabled="isLoadingContacts"
          class="contacts-pagination__select"
          @change="onPageSizeChange"
        >
          <el-option
            v-for="size in PAGE_SIZE_OPTIONS"
            :key="String(size)"
            :label="pageSizeLabel(size)"
            :value="size"
          />
        </el-select>
      </div>
      <p v-if="isPageSizeAll && totalContacts > 0" class="contacts-pagination__all-hint">
        {{ t('contacts.allModeHint', {
          selected: selectedCount,
          loaded: pageContacts.length,
          total: totalContacts
        }) }}
      </p>
      <el-pagination
        v-else-if="totalContacts > 0"
        :current-page="currentPage"
        :page-size="paginationPageSize"
        :total="totalContacts"
        :disabled="isLoadingContacts"
        :hide-on-single-page="false"
        layout="total, prev, pager, next"
        @current-change="onPageChange"
      />
    </div>

    <div class="table-card">
      <div class="table-scroll-wrapper">
        <table class="contact-table" :class="{ 'is-resizing': isResizing }">
          <colgroup>
            <col v-if="canViewContacts || demoMode" :style="columnWidthStyle('checkbox')" />
            <col v-if="isColumnVisible('id')" :style="columnWidthStyle('id')" />
            <col v-if="isColumnVisible('type')" :style="columnWidthStyle('type')" />
            <col v-if="isColumnVisible('name')" :style="columnWidthStyle('name')" />
            <col v-if="isColumnVisible('email')" :style="columnWidthStyle('email')" />
            <col v-if="isColumnVisible('phone')" :style="columnWidthStyle('phone')" />
            <col v-if="isColumnVisible('telegram')" :style="columnWidthStyle('telegram')" />
            <col v-if="isColumnVisible('wallet')" :style="columnWidthStyle('wallet')" />
            <col v-if="isColumnVisible('date')" :style="columnWidthStyle('date')" />
            <col v-if="isColumnVisible('eventAt')" :style="columnWidthStyle('eventAt')" />
            <col v-if="isColumnVisible('tags')" :style="columnWidthStyle('tags')" />
            <col v-if="isColumnVisible('blocked')" :style="columnWidthStyle('blocked')" />
            <col v-if="isColumnVisible('languages')" :style="columnWidthStyle('languages')" />
            <col v-if="isColumnVisible('lastMessageAt')" :style="columnWidthStyle('lastMessageAt')" />
            <col v-if="isColumnVisible('comment')" :style="columnWidthStyle('comment')" />
            <col v-if="isColumnVisible('link')" :style="columnWidthStyle('link')" />
            <col v-if="isColumnVisible('file')" :style="columnWidthStyle('file')" />
            <col v-if="isColumnVisible('importedBy')" :style="columnWidthStyle('importedBy')" />
            <col v-if="isColumnVisible('importedByRole')" :style="columnWidthStyle('importedByRole')" />
            <col v-if="isColumnVisible('ownerDomain')" :style="columnWidthStyle('ownerDomain')" />
            <col v-if="isEditorRole || demoMode" :style="columnWidthStyle('settings')" />
          </colgroup>
          <thead>
            <tr>
              <th v-if="canViewContacts || demoMode" class="col-checkbox resizable-th">
                <span class="th-label">
                  <input
                    ref="selectAllCheckboxRef"
                    type="checkbox"
                    class="contact-checkbox"
                    :checked="selectAll"
                    :disabled="demoMode"
                    @change="onSelectAllChange"
                  />
                </span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('checkbox', $event)"
                />
              </th>
              <th v-if="isColumnVisible('id')" class="col-id resizable-th">
                <span class="th-label">{{ t('contacts.id') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('id', $event)"
                />
              </th>
              <th v-if="isColumnVisible('type')" class="col-type resizable-th">
                <span class="th-label">{{ t('contacts.type') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('type', $event)"
                />
              </th>
              <th v-if="isColumnVisible('name')" class="col-name resizable-th">
                <span class="th-label">{{ t('contacts.name') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('name', $event)"
                />
              </th>
              <th v-if="isColumnVisible('email')" class="col-email resizable-th">
                <span class="th-label">{{ t('contacts.email') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('email', $event)"
                />
              </th>
              <th v-if="isColumnVisible('phone')" class="col-phone resizable-th">
                <span class="th-label">{{ t('contacts.phone') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('phone', $event)"
                />
              </th>
              <th v-if="isColumnVisible('telegram')" class="col-telegram resizable-th">
                <span class="th-label">{{ t('contacts.telegram') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('telegram', $event)"
                />
              </th>
              <th v-if="isColumnVisible('wallet')" class="col-wallet resizable-th">
                <span class="th-label">{{ t('contacts.wallet') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('wallet', $event)"
                />
              </th>
              <th v-if="isColumnVisible('date')" class="col-date resizable-th">
                <span class="th-label">{{ t('contacts.createdAt') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('date', $event)"
                />
              </th>
              <th v-if="isColumnVisible('eventAt')" class="col-event-at resizable-th">
                <span class="th-label">{{ t('contacts.crmCalendar.timeColumn') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('eventAt', $event)"
                />
              </th>
              <th v-if="isColumnVisible('tags')" class="col-tags resizable-th">
                <span class="th-label">{{ usePersonalTags ? t('contacts.myTags') : t('contacts.tags') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('tags', $event)"
                />
              </th>
              <th v-if="isColumnVisible('blocked')" class="col-blocked resizable-th">
                <span class="th-label">{{ t('contacts.blocked') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('blocked', $event)"
                />
              </th>
              <th v-if="isColumnVisible('languages')" class="col-languages resizable-th">
                <span class="th-label">{{ t('contacts.languages') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('languages', $event)"
                />
              </th>
              <th v-if="isColumnVisible('lastMessageAt')" class="col-last-message resizable-th">
                <span class="th-label">{{ t('contacts.lastMessageAt') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('lastMessageAt', $event)"
                />
              </th>
              <th v-if="isColumnVisible('comment')" class="col-comment resizable-th">
                <span class="th-label">{{ t('contacts.comment') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('comment', $event)"
                />
              </th>
              <th v-if="isColumnVisible('link')" class="col-link resizable-th">
                <span class="th-label">{{ t('contacts.link') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('link', $event)"
                />
              </th>
              <th v-if="isColumnVisible('file')" class="col-file resizable-th">
                <span class="th-label">{{ t('contacts.file') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('file', $event)"
                />
              </th>
              <th v-if="isColumnVisible('importedBy')" class="col-imported-by resizable-th">
                <span class="th-label">{{ t('contacts.importedBy') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('importedBy', $event)"
                />
              </th>
              <th v-if="isColumnVisible('importedByRole')" class="col-imported-role resizable-th">
                <span class="th-label">{{ t('contacts.importedByRole') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('importedByRole', $event)"
                />
              </th>
              <th v-if="isColumnVisible('ownerDomain')" class="col-owner-domain resizable-th">
                <span class="th-label">{{ t('contacts.ownerDomain') }}</span>
                <span
                  class="col-resize-handle"
                  :title="t('contacts.resizeColumn')"
                  @mousedown="startResize('ownerDomain', $event)"
                />
              </th>
              <th v-if="isEditorRole || demoMode" class="col-settings">
                <button
                  v-if="demoMode"
                  type="button"
                  class="btn btn-outline btn-sm columns-menu-btn"
                  :title="t('contacts.columnsSettings')"
                  disabled
                >
                  {{ t('contacts.columnsSettings') }}
                </button>
                <el-popover v-else placement="bottom-end" :width="240" trigger="click">
                  <template #reference>
                    <button type="button" class="btn btn-outline btn-sm columns-menu-btn" :title="t('contacts.columnsSettings')">
                      {{ t('contacts.columnsSettings') }}
                    </button>
                  </template>
                  <div class="columns-menu">
                    <p class="columns-menu__title">{{ t('contacts.columnsSettings') }}</p>
                    <el-checkbox-group
                      v-model="visibleColumnKeys"
                      class="columns-menu__list"
                      @change="saveVisibleColumns"
                    >
                      <el-checkbox
                        v-for="column in toggleableColumns"
                        :key="column.key"
                        :value="column.key"
                        :label="column.key"
                      >
                        {{ t(column.labelKey) }}
                      </el-checkbox>
                    </el-checkbox-group>
                    <el-button class="columns-menu__reset" size="small" link @click="resetVisibleColumns">
                      {{ t('contacts.columnsReset') }}
                    </el-button>
                  </div>
                </el-popover>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="isLoadingContacts">
              <td :colspan="tableColspan" class="loading-row">{{ t('contacts.loading') }}</td>
            </tr>
            <tr v-else-if="!pageContacts.length">
              <td :colspan="tableColspan" class="loading-row">{{ t('contacts.notFound') }}</td>
            </tr>
            <tr
              v-for="contact in pageContacts"
              :key="contact.id"
              class="contact-row"
              :class="{
                'new-contact-row': newIds.includes(contact.id),
                'contact-row--editor': contact.role === 'editor',
              }"
              @click="goToContactDetails(contact.id)"
            >
              <td v-if="canViewContacts || demoMode" class="col-checkbox" @click.stop>
                <input
                  type="checkbox"
                  class="contact-checkbox"
                  :checked="isContactSelected(contact.id)"
                  :disabled="demoMode"
                  @change="onContactCheckboxChange(contact, $event)"
                />
              </td>
              <td v-if="isColumnVisible('id')" class="col-id">{{ contact.id }}</td>
              <td v-if="isColumnVisible('type')" class="col-type">
                <span
                  v-if="getRoleDisplayName(contact.role)"
                  :class="getRoleClass(contact.role)"
                >
                  {{ contact.role === 'editor' ? t('contacts.roleManager') : getRoleDisplayName(contact.role) }}
                </span>
                <span v-else class="user-badge">{{ t('common.unknown') }}</span>
              </td>
              <td
                v-if="isColumnVisible('name')"
                class="col-name copyable-cell"
                :title="contact.name ? t('contacts.clickToCopy') : ''"
                @click.stop="copyContactCell(contact.name)"
              >
                {{ contact.name || '-' }}
              </td>
              <td
                v-if="isColumnVisible('email')"
                class="col-email personal-field"
                :class="{ 'personal-field--revealed': isFieldRevealed(contact.id, 'email') }"
                :title="getFieldTitle(contact.id, 'email', contact.email)"
                @click.stop="onPersonalFieldClick(contact.id, 'email', contact.email)"
              >{{ getPersonalFieldDisplay(contact.id, 'email', contact.email) }}</td>
              <td
                v-if="isColumnVisible('phone')"
                class="col-phone personal-field"
                :class="{ 'personal-field--revealed': isFieldRevealed(contact.id, 'phone') }"
                :title="getFieldTitle(contact.id, 'phone', contact.phone)"
                @click.stop="onPersonalFieldClick(contact.id, 'phone', contact.phone)"
              >{{ getPersonalFieldDisplay(contact.id, 'phone', contact.phone) }}</td>
              <td
                v-if="isColumnVisible('telegram')"
                class="col-telegram personal-field"
                :class="{ 'personal-field--revealed': isFieldRevealed(contact.id, 'telegram') }"
                :title="getFieldTitle(contact.id, 'telegram', contact.telegram)"
                @click.stop="toggleFieldReveal(contact.id, 'telegram')"
              >{{ getPersonalFieldDisplay(contact.id, 'telegram', contact.telegram) }}</td>
              <td
                v-if="isColumnVisible('wallet')"
                class="col-wallet personal-field"
                :class="{ 'personal-field--revealed': isFieldRevealed(contact.id, 'wallet') }"
                :title="getFieldTitle(contact.id, 'wallet', contact.wallet)"
                @click.stop="toggleFieldReveal(contact.id, 'wallet')"
              >{{ getPersonalFieldDisplay(contact.id, 'wallet', contact.wallet) }}</td>
              <td v-if="isColumnVisible('date')" class="col-date">{{ formatContactDate(contact.created_at) }}</td>
              <td v-if="isColumnVisible('eventAt')" class="col-event-at">{{ formatContactEventAt(contact) }}</td>
              <td v-if="isColumnVisible('tags')" class="col-tags">{{ formatContactTags(contact) }}</td>
              <td v-if="isColumnVisible('blocked')" class="col-blocked">{{ formatContactBlocked(contact) }}</td>
              <td v-if="isColumnVisible('languages')" class="col-languages">{{ formatContactLanguages(contact) }}</td>
              <td v-if="isColumnVisible('lastMessageAt')" class="col-last-message">{{ formatContactLastMessageAt(contact) }}</td>
              <td v-if="isColumnVisible('comment')" class="col-comment" :title="stripAutoEnrichMarkers(contact.crm_comment || '')">
                {{ formatContactComment(contact) }}
              </td>
              <td v-if="isColumnVisible('link')" class="col-link" @click.stop>
                <a
                  v-if="contact.crm_link"
                  :href="contact.crm_link"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="contact-link"
                  :title="t('contacts.clickToCopyOrOpen')"
                  @click="onCrmLinkClick($event, contact.crm_link)"
                >{{ formatContactLink(contact.crm_link) }}</a>
                <span v-else>-</span>
              </td>
              <td v-if="isColumnVisible('file')" class="col-file" @click.stop>
                <a
                  v-if="getPrimaryContactFile(contact)"
                  :href="getPrimaryContactFile(contact).url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="contact-link"
                >{{ getPrimaryContactFile(contact).originalName }}</a>
                <span v-else>-</span>
              </td>
              <td v-if="isColumnVisible('importedBy')" class="col-imported-by" :title="formatImportedBy(contact)">
                {{ formatImportedBy(contact) }}
              </td>
              <td v-if="isColumnVisible('importedByRole')" class="col-imported-role">
                {{ formatImportedByRole(contact) }}
              </td>
              <td v-if="isColumnVisible('ownerDomain')" class="col-owner-domain">
                {{ contact.owner_domain || '-' }}
              </td>
              <td v-if="isEditorRole" class="col-settings" />
            </tr>
          </tbody>
        </table>
        <div
          v-if="isPageSizeAll"
          ref="scrollSentinelRef"
          class="contacts-scroll-sentinel"
          aria-hidden="true"
        >
          <span v-if="isLoadingMore">{{ t('common.loading') }}</span>
          <span v-else-if="!scrollHasMore && pageContacts.length">{{ t('contacts.allModeLoaded') }}</span>
        </div>
      </div>
    </div>

    <el-dialog
      v-model="bulkTagsDialogVisible"
      :title="t('contacts.bulkManageTagsTitle', { count: selectedRegisteredUserIds.length })"
      width="480px"
    >
      <p class="bulk-tags-hint">{{ t('contacts.bulkManageTagsHint') }}</p>
      <el-select
        v-model="bulkSelectedTagIds"
        multiple
        filterable
        collapse-tags
        collapse-tags-tooltip
        :placeholder="availableTags.length ? t('contacts.selectTags') : t('contacts.noTagsAvailable')"
        :disabled="!availableTags.length || bulkTagsLoading"
        class="bulk-tags-select"
      >
        <el-option
          v-for="tag in availableTags"
          :key="tag.id"
          :label="tag.description ? `${tag.name} (${tag.description})` : tag.name"
          :value="tag.id"
        />
      </el-select>
      <template #footer>
        <el-button :disabled="bulkTagsLoading" @click="bulkTagsDialogVisible = false">{{ t('common.cancel') }}</el-button>
        <el-button
          type="danger"
          plain
          :loading="bulkTagsLoading"
          :disabled="!bulkSelectedTagIds.length"
          @click="applyBulkRemoveTags"
        >
          {{ t('contacts.bulkRemoveTagsApply') }}
        </el-button>
        <el-button
          type="primary"
          :loading="bulkTagsLoading"
          :disabled="!bulkSelectedTagIds.length"
          @click="applyBulkTags"
        >
          {{ t('contacts.bulkAddTagsApply') }}
        </el-button>
      </template>
    </el-dialog>

    <CrmEventFormDialog
      v-model="crmEventDialogVisible"
      :contact-id="crmEventContactId"
      @saved="onCrmEventSaved"
    />
  </div>
</template>

<script setup>
import { defineProps, computed, ref, onMounted, watch, onUnmounted, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter, useRoute, onBeforeRouteLeave } from 'vue-router';
import { ElSelect, ElOption, ElForm, ElFormItem, ElInput, ElDatePicker, ElButton, ElMessageBox, ElMessage, ElPagination, ElPopover, ElCheckbox, ElCheckboxGroup } from 'element-plus';
import messagesService from '../services/messagesService';
import { getContacts, getContactIds } from '../services/contactsService';
import contactsService from '../services/contactsService';
import crmCalendarService from '@/services/crmCalendarService';
import CrmEventFormDialog from '@/components/contacts/CrmEventFormDialog.vue';
import { calendarFilterBounds } from '@/utils/crmCalendarRange';
import {
  CONTACTS_FILTERS_PREFERENCE_KEY,
  getPreference,
  setPreference
} from '../services/userPreferencesService';
import { usePermissions } from '@/composables/usePermissions';
import { canAccessPath, ensureScreenAccessLoaded } from '@/composables/useScreenAccess.js';
import { useAuthContext } from '@/composables/useAuth';
import { useInboxUnread } from '@/composables/useInboxUnread';
import inboundCallService from '@/services/inboundCallService';
import { useRoles } from '@/composables/useRoles';
import { loadClientTagsList, resolveClientTagsTableId } from '../utils/clientTagsTable';
import websocketServiceModule from '../services/websocketService';
import { useTagsWebSocket } from '../composables/useTagsWebSocket';
import { useResizableColumns } from '@/composables/useResizableColumns';
import {
  useContactTableColumns,
  hydrateContactTableColumns,
  CONTACT_TABLE_COLUMNS
} from '@/composables/useContactTableColumns';
import { stripAutoEnrichMarkers } from '@/utils/helpers';
import { copyTextToClipboard } from '@/utils/browserBookmark';

ensureScreenAccessLoaded();
const route = useRoute();
const CONTACT_TABLE_COLUMN_WIDTHS = {
  checkbox: 44,
  id: 72,
  type: 104,
  name: 180,
  email: 150,
  phone: 130,
  telegram: 130,
  wallet: 150,
  date: 168,
  eventAt: 200,
  tags: 180,
  blocked: 120,
  languages: 140,
  lastMessageAt: 168,
  comment: 220,
  link: 180,
  file: 160,
  settings: 120
};

const {
  visibleColumnKeys,
  toggleableColumns,
  isColumnVisible: isSavedColumnVisible,
  saveVisibleColumns,
  resetVisibleColumns
} = useContactTableColumns();

const calendarPreset = ref('');
const calendarFilterDate = ref('');
const agendaByContactId = ref({});
const crmEventDialogVisible = ref(false);
const crmEventContactId = ref(null);

function isColumnVisible(key) {
  if (key === 'eventAt' && calendarPreset.value) return true;
  if (!isEditorRole.value) {
    if (key === 'tags' && usePersonalTags.value) return true;
    if (key === 'file' && usePersonalTags.value) return true;
    const column = CONTACT_TABLE_COLUMNS.find((item) => item.key === key);
    return column?.defaultVisible ?? false;
  }
  return isSavedColumnVisible(key);
}

const { startResize, columnWidthStyle, isResizing } = useResizableColumns(
  'contact-table-column-widths',
  CONTACT_TABLE_COLUMN_WIDTHS
);

const { t } = useI18n();
const props = defineProps({
  contacts: { type: Array, default: () => [] },
  newContacts: { type: Array, default: () => [] },
  newMessages: { type: Array, default: () => [] },
  markMessagesAsReadForUser: { type: Function, default: null },
  markContactAsRead: { type: Function, default: null },
  demoMode: { type: Boolean, default: false }
});

const PAGE_SIZE_OPTIONS = [100, 500, 1000, 0];
const PAGE_SIZE_ALL = 0;
/** В режиме «Все» строки таблицы подгружаются порциями при скролле */
const ALL_MODE_CHUNK = 100;
const newIds = computed(() => props.newContacts.map(c => c.id));
const router = useRouter();
const { canViewContacts, canSendToUsers, canDeleteData, canDeleteMessages, canBroadcast, canChatWithAdmins, canScheduleCalls, canEditData, canEditContacts, canEditPersonalContactFields, canImportContacts, canManageTags, isEditor } = usePermissions();
const { userAccessLevel, userId, isAuthenticated } = useAuthContext();
const usePersonalTags = computed(() => canEditPersonalContactFields.value && !canManageTags.value);

const calendarFilterLabel = computed(() => {
  if (calendarPreset.value === 'today') return t('contacts.crmCalendar.today');
  if (calendarPreset.value === 'week') return t('contacts.crmCalendar.week');
  if (calendarPreset.value === 'month') return t('contacts.crmCalendar.month');
  if (calendarPreset.value === 'date') return t('contacts.crmCalendar.onDate');
  return t('contacts.crmCalendar.button');
});
const showInboundCallsButton = computed(() =>
  !props.demoMode && isEditor.value && canAccessPath('/inbound-calls')
);
const inboundUnseenCount = ref(0);
let inboundUnseenTimer = null;
let unsubscribeInboundJournal = null;

async function loadInboundUnseen() {
  if (!showInboundCallsButton.value) return;
  try {
    inboundUnseenCount.value = await inboundCallService.unseenCount();
  } catch {
    /* бейдж необязателен */
  }
}

function scheduleInboundUnseen() {
  if (inboundUnseenTimer) clearTimeout(inboundUnseenTimer);
  inboundUnseenTimer = setTimeout(loadInboundUnseen, 500);
}

const showScheduleCallButton = computed(() =>
  canScheduleCalls.value
  && (
    canAccessPath('/contacts-list/calls/calendar')
    || canAccessPath('/contacts/:id/conference')
  )
);
const { getRoleDisplayName, getRoleClass, fetchRoles } = useRoles();
const { onTagsUpdate } = useTagsWebSocket();
const { onTableUpdate } = websocketServiceModule;

let unsubscribeTagsTableUpdate = null;
let infiniteScrollObserver = null;

async function setupTagsTableWebSocket() {
  if (unsubscribeTagsTableUpdate) {
    unsubscribeTagsTableUpdate();
    unsubscribeTagsTableUpdate = null;
  }

  if (!isEditorRole.value) {
    return;
  }

  try {
    const tableId = await resolveClientTagsTableId();
    if (!tableId) {
      return;
    }
    unsubscribeTagsTableUpdate = onTableUpdate(tableId, () => {
      loadAvailableTags();
    });
  } catch (error) {
    console.error('[ContactTable] Ошибка подписки на таблицу тегов:', error);
  }
}

const pageContacts = ref([]);
const totalContacts = ref(0);
const currentPage = ref(1);
const pageSize = ref(100);
const isLoadingContacts = ref(false);
const isLoadingMore = ref(false);
const scrollHasMore = ref(false);
const scrollSentinelRef = ref(null);
const selectedContactsCache = ref({});

const isPageSizeAll = computed(() => Number(pageSize.value) === PAGE_SIZE_ALL);
const paginationPageSize = computed(() => (
  PAGE_SIZE_OPTIONS.includes(Number(pageSize.value)) && Number(pageSize.value) > 0
    ? Number(pageSize.value)
    : 100
));

function pageSizeLabel(size) {
  return Number(size) === PAGE_SIZE_ALL ? t('common.all') : String(size);
}

function resolvePageLimit() {
  const n = Number(pageSize.value);
  if (n === PAGE_SIZE_ALL) return PAGE_SIZE_ALL;
  return PAGE_SIZE_OPTIONS.includes(n) ? n : 100;
}

// Фильтры
const filterSearch = ref('');
const filterContactType = ref('all');
const filterCreatedDateFrom = ref('');
const filterCreatedDateTo = ref('');
const filterMessageDateFrom = ref('');
const filterMessageDateTo = ref('');
const filterNewMessages = ref('');
const filterNewMessagesDate = ref('');
const filterBlocked = ref('all');

// Уведомления для приватных сообщений — общий счётчик, обновляется по WS
const { unreadPrivate: privateUnreadCount } = useInboxUnread();

const availableTags = ref([]);
const selectedTagIds = ref([]);
const excludedTagIds = ref([]);
const isLoadingTags = ref(false);

async function loadAvailableTags() {
  isLoadingTags.value = true;
  try {
    if (usePersonalTags.value) {
      const data = await contactsService.getMyTagsDictionary();
      availableTags.value = Array.isArray(data?.tags) ? data.tags : [];
    } else if (isEditorRole.value) {
      availableTags.value = await loadClientTagsList();
    } else {
      availableTags.value = [];
    }
  } catch (error) {
    console.error('[ContactTable] Ошибка загрузки тегов:', error);
    availableTags.value = [];
  } finally {
    isLoadingTags.value = false;
  }
}

onTagsUpdate(() => {
  loadAvailableTags();
});

const bulkTagsDialogVisible = ref(false);
const bulkSelectedTagIds = ref([]);
const bulkTagsLoading = ref(false);

const selectedIds = ref([]);
const suppressContactsWsReload = ref(false);
const BULK_DELETE_CHUNK = 500;
const selectAll = ref(false);
/** Пользователь явно выбрал все по фильтру (режим «все»). Не восстанавливать после «Снять выбор». */
const keepAllMatchingSelection = ref(false);
let selectAllRequestId = 0;
const selectAllCheckboxRef = ref(null);
const revealedFields = ref({});
let searchDebounceTimer = null;
let filtersSaveTimer = null;
const filtersHydrated = ref(false);

function normalizeContactId(id) {
  return id == null ? '' : String(id);
}

const selectedCount = computed(() => {
  const unique = new Set(selectedIds.value.map(normalizeContactId).filter(Boolean));
  return unique.size;
});

const hasSingleSelection = computed(() => selectedCount.value === 1);

const selectedIdsForActions = computed(() => {
  const seen = new Set();
  const result = [];
  for (const id of selectedIds.value) {
    const norm = normalizeContactId(id);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(id);
  }
  return result;
});

/** Только зарегистрированные пользователи (гости guest_* не поддерживают теги/рассылку) */
const selectedRegisteredUserIds = computed(() => (
  selectedIdsForActions.value.filter((id) => {
    const n = Number(id);
    return Number.isInteger(n) && n > 0;
  })
));

const selectedGuestCount = computed(() => (
  selectedIdsForActions.value.length - selectedRegisteredUserIds.value.length
));

function isContactSelected(id) {
  const norm = normalizeContactId(id);
  return selectedIds.value.some(sid => normalizeContactId(sid) === norm);
}

function addIdsToSelection(ids) {
  const existing = new Set(selectedIds.value.map(normalizeContactId));
  const next = [...selectedIds.value];
  for (const id of ids) {
    const norm = normalizeContactId(id);
    if (!norm || existing.has(norm)) continue;
    existing.add(norm);
    next.push(id);
  }
  selectedIds.value = next;
}

function removeIdsFromSelection(ids) {
  const removeSet = new Set(ids.map(normalizeContactId));
  selectedIds.value = selectedIds.value.filter(id => !removeSet.has(normalizeContactId(id)));
}

function onContactCheckboxChange(contact, event) {
  if (event.target.checked) {
    addIdsToSelection([contact.id]);
    cacheContacts([contact]);
  } else {
    keepAllMatchingSelection.value = false;
    removeIdsFromSelection([contact.id]);
  }
  updateSelectAllState();
}

function onSelectAllChange(event) {
  const checked = event.target.checked;
  if (isPageSizeAll.value) {
    if (checked) {
      keepAllMatchingSelection.value = true;
      selectAllMatchingIds().then(() => {
        updateSelectAllState();
        updateSelectAllIndeterminate();
      });
    } else {
      clearSelection();
      updateSelectAllState();
      updateSelectAllIndeterminate();
    }
    return;
  }
  keepAllMatchingSelection.value = false;
  selectAll.value = checked;
  const pageIds = pageContacts.value.map(c => c.id);
  if (checked) {
    addIdsToSelection(pageIds);
    cacheContacts(pageContacts.value);
  } else {
    removeIdsFromSelection(pageIds);
  }
}

function personalFieldKey(contactId, field) {
  return `${contactId}:${field}`;
}

function isFieldRevealed(contactId, field) {
  return Boolean(revealedFields.value[personalFieldKey(contactId, field)]);
}

function revealField(contactId, field) {
  const key = personalFieldKey(contactId, field);
  if (revealedFields.value[key]) return;
  revealedFields.value = {
    ...revealedFields.value,
    [key]: true
  };
}

function toggleFieldReveal(contactId, field) {
  const key = personalFieldKey(contactId, field);
  if (revealedFields.value[key]) {
    const next = { ...revealedFields.value };
    delete next[key];
    revealedFields.value = next;
    return;
  }
  revealedFields.value = {
    ...revealedFields.value,
    [key]: true
  };
}

function clearRevealedFields() {
  revealedFields.value = {};
}

async function copyContactCell(value) {
  const text = String(value || '').trim();
  if (!text || text === '-') return;
  const ok = await copyTextToClipboard(text);
  if (ok) ElMessage.success(t('contacts.copied'));
  else ElMessage.error(t('contacts.copyError'));
}

async function onPersonalFieldClick(contactId, field, value) {
  const text = String(value || '').trim();
  if (!text || text === '-') return;
  revealField(contactId, field);
  await copyContactCell(text);
}

function isOpenModifier(event) {
  return Boolean(event?.metaKey || event?.ctrlKey || event?.button === 1);
}

async function onCrmLinkClick(event, url) {
  if (isOpenModifier(event)) return;
  event.preventDefault();
  await copyContactCell(url);
}

function getCompactMask(field, value) {
  if (field === 'email') return '•••@•••';
  if (field === 'phone') return '•••';
  if (field === 'telegram') return String(value).startsWith('@') ? '@•••' : '•••';
  if (field === 'wallet') return String(value).startsWith('0x') ? '0x•••' : '•••';
  return '••••';
}

function getPersonalFieldDisplay(contactId, field, value) {
  if (!value || value === '-') return '-';
  if (isFieldRevealed(contactId, field)) return value;
  return getCompactMask(field, value);
}

function getFieldTitle(contactId, field, value) {
  if (!value || value === '-') return '';
  if (field === 'email' || field === 'phone') return t('contacts.clickToCopy');
  return isFieldRevealed(contactId, field) ? t('contacts.clickToHide') : t('contacts.clickToReveal');
}

function clearSelection() {
  selectAllRequestId += 1;
  keepAllMatchingSelection.value = false;
  selectedIds.value = [];
  selectAll.value = false;
  updateSelectAllIndeterminate();
}

function cacheContacts(contacts) {
  for (const contact of contacts) {
    selectedContactsCache.value[normalizeContactId(contact.id)] = contact;
  }
}

function getContactByIdLocal(id) {
  const norm = normalizeContactId(id);
  if (selectedContactsCache.value[norm]) {
    return selectedContactsCache.value[norm];
  }
  return pageContacts.value.find(c => normalizeContactId(c.id) === norm) || null;
}

/** Приват: ровно один зарегистрированный. Публичное (рассылка): два и больше. Звонок: 1–3. */
const canStartPrivateMessage = computed(() => selectedRegisteredUserIds.value.length === 1);
const canStartPublicBroadcast = computed(() => selectedRegisteredUserIds.value.length >= 2);
const canStartCall = computed(() => {
  const n = selectedRegisteredUserIds.value.length;
  return n >= 1 && n <= 3;
});

const hasBulkActions = computed(() => isEditorRole.value || canManageTags.value || usePersonalTags.value || canBroadcast.value || canEditContacts.value || canDeleteMessages.value || canDeleteData.value);

const canCreateCrmEvent = computed(() => (
  canViewContacts.value && selectedRegisteredUserIds.value.length === 1
));

const showAdvancedFilters = ref(false);

const hasAdvancedFilters = computed(() => Boolean(
  filterCreatedDateFrom.value
  || filterCreatedDateTo.value
  || filterMessageDateFrom.value
  || filterMessageDateTo.value
  || filterNewMessages.value
  || filterNewMessagesDate.value
  || (filterBlocked.value && filterBlocked.value !== 'all')
  || selectedTagIds.value.length > 0
  || excludedTagIds.value.length > 0
));

function toggleAdvancedFilters() {
  showAdvancedFilters.value = !showAdvancedFilters.value;
  scheduleSaveFilters();
}

function parseDateOnly(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const raw = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const parsed = new Date(`${raw}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? '' : parsed;
}

function buildFiltersSnapshot() {
  return {
    search: filterSearch.value || '',
    contactType: filterContactType.value || 'all',
    createdDateFrom: formatDateOnly(filterCreatedDateFrom.value) || null,
    createdDateTo: formatDateOnly(filterCreatedDateTo.value) || null,
    messageDateFrom: formatDateOnly(filterMessageDateFrom.value) || null,
    messageDateTo: formatDateOnly(filterMessageDateTo.value) || null,
    newMessages: filterNewMessages.value || '',
    newMessagesDate: formatDateOnly(filterNewMessagesDate.value) || null,
    blocked: filterBlocked.value || 'all',
    tagIds: Array.isArray(selectedTagIds.value) ? [...selectedTagIds.value] : [],
    excludeTagIds: Array.isArray(excludedTagIds.value) ? [...excludedTagIds.value] : [],
    pageSize: resolvePageLimit(),
    currentPage: Math.max(1, Number(currentPage.value) || 1),
    showAdvancedFilters: Boolean(showAdvancedFilters.value)
  };
}

function restoreFiltersSnapshot(saved) {
  if (!saved || typeof saved !== 'object') return false;

  filterSearch.value = typeof saved.search === 'string' ? saved.search : '';
  filterContactType.value = saved.contactType || 'all';
  filterCreatedDateFrom.value = parseDateOnly(saved.createdDateFrom);
  filterCreatedDateTo.value = parseDateOnly(saved.createdDateTo);
  filterMessageDateFrom.value = parseDateOnly(saved.messageDateFrom);
  filterMessageDateTo.value = parseDateOnly(saved.messageDateTo);
  filterNewMessages.value = ['yes', '24h', 'date'].includes(saved.newMessages)
    ? saved.newMessages
    : '';
  filterNewMessagesDate.value = parseDateOnly(saved.newMessagesDate);
  filterBlocked.value = saved.blocked || 'all';

  const allowedTagIds = new Set(availableTags.value.map((tag) => tag.id));
  const restoredTagIds = Array.isArray(saved.tagIds)
    ? saved.tagIds
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0 && allowedTagIds.has(id))
    : [];
  selectedTagIds.value = restoredTagIds;
  const restoredExcludeTagIds = Array.isArray(saved.excludeTagIds)
    ? saved.excludeTagIds
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0 && allowedTagIds.has(id))
    : [];
  excludedTagIds.value = restoredExcludeTagIds;

  const nextPageSize = Number(saved.pageSize);
  pageSize.value = PAGE_SIZE_OPTIONS.includes(nextPageSize) ? nextPageSize : 100;

  const nextPage = Number(saved.currentPage);
  currentPage.value = Number.isInteger(nextPage) && nextPage > 0 ? nextPage : 1;

  if (typeof saved.showAdvancedFilters === 'boolean') {
    showAdvancedFilters.value = saved.showAdvancedFilters;
  } else if (
    filterCreatedDateFrom.value
    || filterCreatedDateTo.value
    || filterMessageDateFrom.value
    || filterMessageDateTo.value
    || filterNewMessages.value
    || filterNewMessagesDate.value
    || (filterBlocked.value && filterBlocked.value !== 'all')
    || selectedTagIds.value.length > 0
    || excludedTagIds.value.length > 0
  ) {
    showAdvancedFilters.value = true;
  }

  return true;
}

async function loadSavedFilters() {
  try {
    const saved = await getPreference(CONTACTS_FILTERS_PREFERENCE_KEY);
    restoreFiltersSnapshot(saved);
  } catch (error) {
    console.log('[ContactTable] Не удалось загрузить сохранённые фильтры:', error.message);
  } finally {
    filtersHydrated.value = true;
  }
}

function scheduleSaveFilters() {
  if (!filtersHydrated.value || !isAuthenticated.value) return;
  if (filtersSaveTimer) clearTimeout(filtersSaveTimer);
  filtersSaveTimer = setTimeout(async () => {
    try {
      await setPreference(CONTACTS_FILTERS_PREFERENCE_KEY, buildFiltersSnapshot(), { version: 1 });
    } catch (error) {
      console.log('[ContactTable] Не удалось сохранить фильтры:', error.message);
    }
  }, 400);
}

async function flushSaveFilters() {
  if (!filtersHydrated.value || !isAuthenticated.value) return;
  if (filtersSaveTimer) {
    clearTimeout(filtersSaveTimer);
    filtersSaveTimer = null;
  }
  try {
    await setPreference(CONTACTS_FILTERS_PREFERENCE_KEY, buildFiltersSnapshot(), { version: 1 });
  } catch (error) {
    console.log('[ContactTable] Не удалось сохранить фильтры:', error.message);
  }
}

const isEditorRole = computed(() => userAccessLevel.value?.level === 'editor');

const tableColspan = computed(() => {
  let count = isEditorRole.value
    ? visibleColumnKeys.value.length
    : CONTACT_TABLE_COLUMNS.filter((column) => column.defaultVisible).length;
  if (canViewContacts.value || props.demoMode) count += 1;
  if (isEditorRole.value || props.demoMode) count += 1;
  return Math.max(count, 1);
});

const tagNameById = computed(() => {
  const map = new Map();
  availableTags.value.forEach((tag) => {
    map.set(tag.id, tag.name);
  });
  return map;
});

function formatContactDate(value) {
  return value ? new Date(value).toLocaleString() : '-';
}

function formatContactTags(contact) {
  const tagIds = usePersonalTags.value
    ? (Array.isArray(contact.my_tag_ids) ? contact.my_tag_ids : [])
    : (Array.isArray(contact.tag_ids) ? contact.tag_ids : []);
  if (!tagIds.length) return '-';
  const names = tagIds
    .map((tagId) => tagNameById.value.get(tagId) || `#${tagId}`)
    .filter(Boolean);
  return names.length ? names.join(', ') : '-';
}

function formatContactBlocked(contact) {
  if (contact.is_blocked) return t('contacts.blockedYes');
  return t('contacts.blockedNo');
}

function formatContactLanguages(contact) {
  const languages = Array.isArray(contact.preferred_language) ? contact.preferred_language : [];
  return languages.length ? languages.join(', ') : '-';
}

function formatContactComment(contact) {
  const value = stripAutoEnrichMarkers(contact.crm_comment || '').trim();
  if (!value) return '-';
  return value.length > 60 ? `${value.slice(0, 60)}…` : value;
}

function formatContactLink(value) {
  if (!value) return '-';
  return value.length > 40 ? `${value.slice(0, 40)}…` : value;
}

function getPrimaryContactFile(contact) {
  return Array.isArray(contact.crm_files) && contact.crm_files.length ? contact.crm_files[0] : null;
}

function formatContactLastMessageAt(contact) {
  const value = contact.last_message_at || contact.guest_info?.last_message_at;
  return formatContactDate(value);
}

function formatContactEventAt(contact) {
  const value = contact.event_at;
  if (!value) return '-';
  const time = formatContactDate(value);
  const kind = contact.event_kind === 'conference'
    ? t('contacts.crmCalendar.kindConference')
    : contact.event_kind === 'crm'
      ? t('contacts.crmCalendar.kindEvent')
      : '';
  return kind ? `${time} · ${kind}` : time;
}

function formatImportedBy(contact) {
  if (contact.imported_by_email) return contact.imported_by_email;
  if (contact.imported_by_user_id) return `#${contact.imported_by_user_id}`;
  return '-';
}

function formatImportedByRole(contact) {
  if (!contact.imported_by_role) return '-';
  return getRoleDisplayName(contact.imported_by_role) || contact.imported_by_role;
}

watch(showAdvancedFilters, (isOpen) => {
  if (isOpen) {
    loadAvailableTags();
  }
});

watch(isEditorRole, async (isEditor) => {
  if (isEditor) {
    await loadAvailableTags();
    await setupTagsTableWebSocket();
  } else if (usePersonalTags.value) {
    await loadAvailableTags();
    if (unsubscribeTagsTableUpdate) {
      unsubscribeTagsTableUpdate();
      unsubscribeTagsTableUpdate = null;
    }
  } else {
    availableTags.value = [];
    if (unsubscribeTagsTableUpdate) {
      unsubscribeTagsTableUpdate();
      unsubscribeTagsTableUpdate = null;
    }
  }
});

watch(usePersonalTags, async (enabled) => {
  if (enabled) await loadAvailableTags();
}, { immediate: true });

function buildFilterParams(options = {}) {
  const append = Boolean(options.append);
  let limit;
  let offset;

  if (isPageSizeAll.value) {
    limit = ALL_MODE_CHUNK;
    offset = append ? pageContacts.value.length : 0;
  } else {
    limit = resolvePageLimit();
    offset = Math.max(0, (currentPage.value - 1) * limit);
  }

  const params = { limit, offset };
  if (selectedTagIds.value.length > 0) {
    if (usePersonalTags.value) params.myTagIds = selectedTagIds.value.join(',');
    else params.tagIds = selectedTagIds.value.join(',');
  }
  if (excludedTagIds.value.length > 0) {
    if (usePersonalTags.value) params.excludeMyTagIds = excludedTagIds.value.join(',');
    else params.excludeTagIds = excludedTagIds.value.join(',');
  }
  if (filterCreatedDateFrom.value) params.createdDateFrom = formatDateOnly(filterCreatedDateFrom.value);
  if (filterCreatedDateTo.value) params.createdDateTo = formatDateOnly(filterCreatedDateTo.value);
  if (filterMessageDateFrom.value) params.messageDateFrom = formatDateOnly(filterMessageDateFrom.value);
  if (filterMessageDateTo.value) params.messageDateTo = formatDateOnly(filterMessageDateTo.value);
  if (filterContactType.value && filterContactType.value !== 'all') params.contactType = filterContactType.value;
  if (filterSearch.value) params.search = filterSearch.value;
  if (filterNewMessages.value) params.newMessages = filterNewMessages.value;
  if (filterNewMessages.value === 'date' && filterNewMessagesDate.value) {
    params.newMessagesDate = formatDateOnly(filterNewMessagesDate.value);
  }
  if (filterBlocked.value && filterBlocked.value !== 'all') params.blocked = filterBlocked.value;
  const profileOwner = route.query.owner;
  if (profileOwner != null && String(profileOwner).trim() !== '') {
    params.owner = String(profileOwner).trim();
  }
  return params;
}

function buildIdsFilterParams() {
  const params = buildFilterParams();
  delete params.limit;
  delete params.offset;
  return { ...params, limit: 0, offset: 0 };
}

async function selectAllMatchingIds() {
  const requestId = ++selectAllRequestId;
  const { ids } = await getContactIds(buildIdsFilterParams());
  if (requestId !== selectAllRequestId) return;
  let nextIds = Array.isArray(ids) ? [...ids] : [];
  if (calendarPreset.value) {
    const ordered = await loadAgendaContactIds();
    const allowed = new Set(ordered.map((id) => Number(id)));
    nextIds = nextIds.filter((id) => allowed.has(Number(id)));
  }
  selectedIds.value = nextIds;
  selectAll.value = selectedIds.value.length > 0;
  keepAllMatchingSelection.value = selectedIds.value.length > 0;
}

function teardownInfiniteScroll() {
  if (infiniteScrollObserver) {
    infiniteScrollObserver.disconnect();
    infiniteScrollObserver = null;
  }
}

async function setupInfiniteScroll() {
  teardownInfiniteScroll();
  if (!isPageSizeAll.value) return;
  await nextTick();
  const el = scrollSentinelRef.value;
  if (!el || typeof IntersectionObserver === 'undefined') return;

  infiniteScrollObserver = new IntersectionObserver((entries) => {
    const hit = entries.some((entry) => entry.isIntersecting);
    if (!hit) return;
    if (!scrollHasMore.value || isLoadingContacts.value || isLoadingMore.value) return;
    loadContactsPage({ append: true });
  }, { root: null, rootMargin: '240px 0px', threshold: 0 });

  infiniteScrollObserver.observe(el);
}

async function loadContactsPage(options = {}) {
  if (props.demoMode) return;
  if (!isAuthenticated.value) return;
  const append = Boolean(options.append) && isPageSizeAll.value;

  if (append) {
    if (isLoadingMore.value || !scrollHasMore.value) return;
    isLoadingMore.value = true;
  } else {
    isLoadingContacts.value = true;
    if (isPageSizeAll.value) {
      pageContacts.value = [];
      scrollHasMore.value = false;
    }
  }

  try {
    if (isPageSizeAll.value && !append && keepAllMatchingSelection.value) {
      await selectAllMatchingIds();
    }

    let result;
    if (calendarPreset.value) {
      result = await loadContactsForCalendarFilter({ append });
    } else {
      agendaByContactId.value = {};
      result = await getContacts(buildFilterParams({ append }));
    }
    const chunk = result.contacts || [];
    totalContacts.value = result.total || 0;

    if (isPageSizeAll.value) {
      if (append) {
        const seen = new Set(pageContacts.value.map((c) => normalizeContactId(c.id)));
        const fresh = chunk.filter((c) => !seen.has(normalizeContactId(c.id)));
        pageContacts.value = pageContacts.value.concat(fresh);
      } else {
        pageContacts.value = chunk;
      }
      scrollHasMore.value = pageContacts.value.length < totalContacts.value;
      cacheContacts(chunk);
      updateSelectAllState();
      updateSelectAllIndeterminate();
      await setupInfiniteScroll();
      return;
    }

    pageContacts.value = chunk;
    scrollHasMore.value = false;
    teardownInfiniteScroll();

    const limit = resolvePageLimit();
    const maxPage = Math.max(1, Math.ceil(totalContacts.value / limit) || 1);
    if (currentPage.value > maxPage && !options.clampRetried) {
      currentPage.value = maxPage;
      isLoadingContacts.value = false;
      scheduleSaveFilters();
      return loadContactsPage({ clampRetried: true });
    }

    cacheContacts(pageContacts.value);
    clearRevealedFields();
    updateSelectAllState();
    updateSelectAllIndeterminate();
  } catch (error) {
    console.error('[ContactTable] Ошибка загрузки контактов:', error);
    ElMessage.error(t('crm.loadContactsError'));
    if (!append) {
      pageContacts.value = [];
      totalContacts.value = 0;
    }
  } finally {
    isLoadingContacts.value = false;
    isLoadingMore.value = false;
  }
}

function updateSelectAllState() {
  if (isPageSizeAll.value) {
    const selectable = pageContacts.value.filter((c) => !String(c.id).startsWith('guest_'));
    if (!selectable.length) {
      selectAll.value = selectedCount.value > 0;
      return;
    }
    selectAll.value = selectable.every((c) => isContactSelected(c.id));
    return;
  }
  const pageIds = pageContacts.value.map(c => normalizeContactId(c.id));
  if (!pageIds.length) {
    selectAll.value = false;
    return;
  }
  const selectedOnPage = selectedIds.value.map(normalizeContactId);
  selectAll.value = pageIds.every(id => selectedOnPage.includes(id));
}

function onNewMessagesFilterChange() {
  if (filterNewMessages.value !== 'date') {
    filterNewMessagesDate.value = '';
  }
  applyFilters(true);
}

function applyFilters(resetPage = true) {
  if (resetPage) currentPage.value = 1;
  if (!isPageSizeAll.value) clearSelection();
  clearRevealedFields();
  loadContactsPage();
  scheduleSaveFilters();
}

function onSearchInput() {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => applyFilters(true), 350);
}

function onPageChange(page) {
  if (isPageSizeAll.value) return;
  if (page === currentPage.value) return;
  currentPage.value = page;
  loadContactsPage();
  scheduleSaveFilters();
}

function onPageSizeChange(size) {
  const nextSize = Number(size);
  pageSize.value = PAGE_SIZE_OPTIONS.includes(nextSize) ? nextSize : 100;
  currentPage.value = 1;
  if (!isPageSizeAll.value) {
    teardownInfiniteScroll();
  }
  loadContactsPage();
  scheduleSaveFilters();
}

function updateSelectAllIndeterminate() {
  const el = selectAllCheckboxRef.value;
  if (!el) return;
  const pageIds = pageContacts.value.map(c => normalizeContactId(c.id));
  if (!pageIds.length) {
    el.indeterminate = false;
    return;
  }
  const selectedOnPageCount = pageIds.filter(id => isContactSelected(id)).length;
  el.indeterminate = selectedOnPageCount > 0 && selectedOnPageCount < pageIds.length;
}

watch(selectedIds, () => {
  const selectedOnPage = pageContacts.value.filter(c => isContactSelected(c.id));
  cacheContacts(selectedOnPage);
  updateSelectAllState();
  updateSelectAllIndeterminate();
}, { deep: true });

watch(pageContacts, () => {
  updateSelectAllState();
  updateSelectAllIndeterminate();
}, { deep: true });

// WebSocket для обновления контактов в реальном времени (+ reconnect после рестарта backend)
let ws = null;
let wsReconnectTimer = null;
let wsReconnectAttempt = 0;
let wsClosedByUs = false;
const WS_RECONNECT_BASE_MS = 1000;
const WS_RECONNECT_MAX_MS = 15000;

function teardownContactsWebSocket() {
  wsClosedByUs = true;
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (ws) {
    ws.onopen = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    ws = null;
  }
}

function scheduleContactsWsReconnect() {
  if (wsClosedByUs) return;
  if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
  const delay = Math.min(
    WS_RECONNECT_BASE_MS * (2 ** wsReconnectAttempt),
    WS_RECONNECT_MAX_MS
  );
  wsReconnectAttempt += 1;
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    setupContactsWebSocket();
  }, delay);
}

function setupContactsWebSocket() {
  if (props.demoMode) return;
  if (wsClosedByUs) return;
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  if (ws) {
    ws.onopen = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    ws = null;
  }

  const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${wsProtocol}://${window.location.host}/ws`);

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'contacts-updated') {
        if (suppressContactsWsReload.value) return;
        fetchRoles();
        loadContactsPage();
      }
    } catch {
      /* ignore bad payload */
    }
  };

  ws.onopen = () => {
    wsReconnectAttempt = 0;
    const uid = userId?.value;
    if (uid) {
      try {
        ws.send(JSON.stringify({ type: 'auth', userId: uid }));
      } catch {
        /* ignore */
      }
    }
  };

  ws.onerror = () => {
    // переподключение через onclose
  };

  ws.onclose = () => {
    ws = null;
    scheduleContactsWsReconnect();
  };
}

/*
 * «Назад» из карточки контакта — на то же место списка: страница прокручивается
 * не окном, а контейнером макета, браузер эту позицию не запоминает.
 */
const SCROLL_STATE_KEY = 'contactsListScroll';
const SCROLL_STATE_TTL_MS = 30 * 60 * 1000;
/** Больше порций при возврате в режиме «Все» не догружаем — иначе долгое ожидание. */
const SCROLL_RESTORE_MAX_CHUNKS = 30;
const SCROLL_RESTORE_TIMEOUT_MS = 2500;
const sectionRef = ref(null);

function findScrollContainer() {
  let node = sectionRef.value?.parentElement;
  while (node && node !== document.body) {
    const overflowY = getComputedStyle(node).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}

function scrollStateKey() {
  return JSON.stringify({ filters: buildFiltersSnapshot(), owner: route.query.owner || '' });
}

function saveScrollState() {
  try {
    sessionStorage.setItem(SCROLL_STATE_KEY, JSON.stringify({
      top: findScrollContainer().scrollTop,
      loaded: pageContacts.value.length,
      key: scrollStateKey(),
      position: window.history.state?.position ?? null,
      at: Date.now(),
    }));
  } catch {
    /* sessionStorage недоступен — без восстановления */
  }
}

function takeScrollState() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SCROLL_STATE_KEY) || 'null');
    sessionStorage.removeItem(SCROLL_STATE_KEY);
    if (!saved || Date.now() - Number(saved.at) > SCROLL_STATE_TTL_MS) return null;
    /* Только возврат на ту же запись истории; заход из меню открывает список сверху */
    if (saved.position == null || saved.position !== window.history.state?.position) return null;
    return saved;
  } catch {
    return null;
  }
}

async function restoreScrollState() {
  const saved = takeScrollState();
  if (!saved || saved.key !== scrollStateKey()) return;
  if (isPageSizeAll.value) {
    let chunks = 0;
    while (
      pageContacts.value.length < saved.loaded
      && scrollHasMore.value
      && chunks < SCROLL_RESTORE_MAX_CHUNKS
    ) {
      chunks += 1;
      await loadContactsPage({ append: true });
    }
  }
  await nextTick();
  const top = Number(saved.top) || 0;
  const started = Date.now();
  await new Promise((resolve) => {
    const tick = () => {
      const el = findScrollContainer();
      if (el.scrollHeight - el.clientHeight >= top || Date.now() - started > SCROLL_RESTORE_TIMEOUT_MS) {
        el.scrollTop = top;
        resolve();
      } else {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
}

onBeforeRouteLeave(() => {
  if (props.demoMode) return;
  saveScrollState();
});

/**
 * Этап A: сначала сохранённые фильтры → таблица (корректный первый /users).
 * roles/теги/счётчики — параллельно в фоне, не блокируют выдачу.
 * Контракт фильтров и API не меняем.
 */
async function bootstrapContactsTable({ restoreScroll = false } = {}) {
  await Promise.all([
    loadSavedFilters(),
    hydrateContactTableColumns()
  ]);

  const sideLoads = Promise.all([
    fetchRoles()
      .then(() => loadAvailableTags())
      .then(() => setupTagsTableWebSocket()),
  ]).catch((error) => {
    console.log('[ContactTable] Фоновая загрузка roles/tags/counts:', error?.message || error);
  });

  await loadContactsPage();
  if (restoreScroll) await restoreScrollState();
  if (!showAdvancedFilters.value && hasAdvancedFilters.value) {
    showAdvancedFilters.value = true;
  }
  // Не ждём sideLoads: таблица уже на экране, теги/счётчики дорисуются
  void sideLoads;
}

onMounted(async () => {
  if (props.demoMode) return;
  if (isAuthenticated.value) {
    try {
      await bootstrapContactsTable({ restoreScroll: true });
    } catch (error) {
      console.log('[ContactTable] Ошибка загрузки в onMounted:', error.message);
    }
  }
  wsClosedByUs = false;
  setupContactsWebSocket();
  unsubscribeInboundJournal = websocketServiceModule.websocketService.onPersistent(
    'inbound-calls-journal-updated',
    scheduleInboundUnseen
  );
  loadInboundUnseen();
});

watch(showInboundCallsButton, (visible) => {
  if (visible) loadInboundUnseen();
});

watch(isAuthenticated, async (newValue) => {
  if (props.demoMode) return;
  if (newValue) {
    try {
      filtersHydrated.value = false;
      await bootstrapContactsTable({ restoreScroll: false });
      wsClosedByUs = false;
      setupContactsWebSocket();
    } catch (error) {
      console.log('[ContactTable] Ошибка загрузки после авторизации:', error.message);
    }
  } else {
    filtersHydrated.value = false;
    pageContacts.value = [];
    totalContacts.value = 0;
    clearSelection();
    teardownContactsWebSocket();
  }
});

watch(() => route.query.owner, async () => {
  if (!isAuthenticated.value) return;
  currentPage.value = 1;
  await loadContactsPage();
});

onUnmounted(() => {
  teardownInfiniteScroll();
  teardownContactsWebSocket();
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
  }
  if (filtersSaveTimer) {
    clearTimeout(filtersSaveTimer);
  }
  if (unsubscribeTagsTableUpdate) {
    unsubscribeTagsTableUpdate();
    unsubscribeTagsTableUpdate = null;
  }
  unsubscribeInboundJournal?.();
  unsubscribeInboundJournal = null;
  if (inboundUnseenTimer) clearTimeout(inboundUnseenTimer);
});

function resetFilters() {
  filterSearch.value = '';
  filterContactType.value = 'all';
  filterCreatedDateFrom.value = '';
  filterCreatedDateTo.value = '';
  filterMessageDateFrom.value = '';
  filterMessageDateTo.value = '';
  filterNewMessages.value = '';
  filterNewMessagesDate.value = '';
  filterBlocked.value = 'all';
  selectedTagIds.value = [];
  excludedTagIds.value = [];
  calendarPreset.value = '';
  calendarFilterDate.value = '';
  showAdvancedFilters.value = false;
  applyFilters(true);
}

function formatDateOnly(date) {
  if (!date) return '';
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDate(date) {
  if (!date) return '-';
  return new Date(date).toLocaleString();
}
async function goToContactDetails(contactId) {
  await flushSaveFilters();
  if (props.markContactAsRead) {
    await props.markContactAsRead(contactId);
  }
  if (props.markMessagesAsReadForUser) {
    props.markMessagesAsReadForUser(contactId);
  }
  router.push({ name: 'contact-details', params: { id: contactId } });
}

async function goToImportContacts() {
  await flushSaveFilters();
  router.push({ name: 'contacts-import' });
}

async function goToCreateContact() {
  await flushSaveFilters();
  router.push({ name: 'contact-profile', params: { id: 'new' } });
}

async function editSelectedContact() {
  if (!hasSingleSelection.value) {
    ElMessage.warning(t('contacts.selectOneToEdit'));
    return;
  }

  const contactId = selectedIdsForActions.value[0];
  if (!contactId) return;
  await flushSaveFilters();
  router.push({ name: 'contact-profile', params: { id: contactId } });
}

async function openChatForSelected() {
  if (!selectedIdsForActions.value.length) return;
  
  const contactId = selectedIdsForActions.value[0];
  
  // Находим контакт в списке
  const contact = getContactByIdLocal(contactId);
  if (!contact) return;
  
  // Открываем чат с этим контактом (user_chat)
  await goToContactDetails(contact.id);
}

// Публичное сообщение с списка = рассылка (≥2 выбранных)
function sendPublicMessage() {
  if (!canStartPublicBroadcast.value) {
    ElMessage.warning(t('contacts.selectForBroadcast'));
    return;
  }
  goToBroadcastPage();
}

// Приватное: ровно один зарегистрированный контакт
function sendPrivateMessage() {
  if (!canStartPrivateMessage.value) {
    ElMessage.warning(t('contacts.selectContactPrivate'));
    return;
  }
  openPrivateChatForSelected();
}

async function openPrivateChatForSelected(contact = null) {
  let targetContact = contact;
  
  // Если контакт не передан, берем из выбранных
  if (!targetContact) {
    if (!selectedIdsForActions.value.length) {
      console.error('[ContactTable] Нет выбранных контактов');
      return;
    }
    
    const contactId = selectedIdsForActions.value[0];
    targetContact = getContactByIdLocal(contactId);
    if (!targetContact) {
      console.error('[ContactTable] Контакт не найден с ID:', contactId);
      return;
    }
  }
  
  // Проверяем, что у контакта есть ID
  if (!targetContact.id) {
    console.error('[ContactTable] У контакта нет ID:', targetContact);
    return;
  }
  
  console.log('[ContactTable] Открываем приватный чат с контактом:', targetContact);
  
  // Открываем приватный чат с этим контактом (admin_chat)
  router.push({ name: 'admin-chat', params: { adminId: targetContact.id } });
}

function goToPersonalMessages() {
  router.push({ name: 'personal-messages' });
}

function goToInboundCalls() {
  router.push({ name: 'inbound-calls' });
}

function goToBroadcastPage() {
  if (!selectedRegisteredUserIds.value.length) {
    if (selectedGuestCount.value > 0) {
      ElMessage.warning(t('contacts.guestsExcludedFromBroadcast'));
    } else {
      ElMessage.warning(t('contacts.selectForBroadcast'));
    }
    return;
  }
  if (selectedGuestCount.value > 0) {
    ElMessage.info(t('contacts.guestsExcludedFromBroadcast'));
  }
  router.push({
    name: 'contacts-broadcast',
    query: { ids: selectedRegisteredUserIds.value.join(',') }
  });
}

function goToBroadcastHistoryPage() {
  router.push({ name: 'contacts-broadcast-history' });
}

async function loadAgendaContactIds() {
  const range = calendarFilterBounds(
    calendarPreset.value,
    'Europe/Moscow',
    new Date(),
    calendarFilterDate.value
  );
  if (!range) {
    agendaByContactId.value = {};
    return [];
  }
  const data = await crmCalendarService.listAgendaContacts(range);
  const items = Array.isArray(data.items) ? data.items : [];
  const map = {};
  for (const item of items) {
    map[String(item.contact_user_id)] = item;
  }
  agendaByContactId.value = map;
  return items.map((item) => item.contact_user_id);
}

function attachAgendaMeta(contacts) {
  return (contacts || []).map((contact) => {
    const item = agendaByContactId.value[String(contact.id)];
    if (!item) return contact;
    return {
      ...contact,
      event_at: item.starts_at,
      event_kind: item.kind,
    };
  });
}

async function loadContactsForCalendarFilter({ append = false } = {}) {
  const ordered = await loadAgendaContactIds();
  const { ids: scopedIds } = await getContactIds(buildIdsFilterParams());
  const allowed = new Set((scopedIds || []).map((id) => Number(id)));
  const filtered = ordered.filter((id) => allowed.has(Number(id)));
  const total = filtered.length;
  let slice;
  if (isPageSizeAll.value) {
    const offset = append ? pageContacts.value.length : 0;
    slice = filtered.slice(offset, offset + ALL_MODE_CHUNK);
  } else {
    const limit = resolvePageLimit();
    const offset = Math.max(0, (currentPage.value - 1) * limit);
    slice = filtered.slice(offset, offset + limit);
  }
  if (!slice.length) {
    return { contacts: [], total, limit: slice.length, offset: 0, hasMore: false };
  }
  const packed = await getContacts({
    ...buildFilterParams({ append: false }),
    ids: slice.join(','),
    limit: 0,
    offset: 0,
  });
  const byId = new Map((packed.contacts || []).map((c) => [Number(c.id), c]));
  const contacts = attachAgendaMeta(
    slice.map((id) => byId.get(Number(id))).filter(Boolean)
  );
  return { contacts, total, limit: slice.length, offset: 0, hasMore: false };
}

function onCalendarFilterCommand(command) {
  if (command === 'reset') {
    calendarPreset.value = '';
    calendarFilterDate.value = '';
    applyFilters(true);
    return;
  }
  if (command === 'date') {
    calendarPreset.value = 'date';
    if (calendarFilterDate.value) applyFilters(true);
    return;
  }
  if (command === 'today' || command === 'week' || command === 'month') {
    calendarPreset.value = command;
    calendarFilterDate.value = '';
    applyFilters(true);
  }
}

function onCalendarDateChange() {
  if (calendarPreset.value !== 'date') return;
  if (!calendarFilterDate.value) {
    agendaByContactId.value = {};
    pageContacts.value = [];
    totalContacts.value = 0;
    return;
  }
  applyFilters(true);
}

function openCreateCrmEvent() {
  if (selectedCount.value !== 1) {
    ElMessage.warning(t('contacts.crmCalendar.needOneContact'));
    return;
  }
  const id = selectedIdsForActions.value[0];
  if (!id || String(id).startsWith('guest_')) {
    ElMessage.warning(t('contacts.crmCalendar.needOneContact'));
    return;
  }
  crmEventContactId.value = id;
  crmEventDialogVisible.value = true;
}

function onCrmEventSaved() {
  loadContactsPage();
}

/** Чекбоксы → календарь назначения (/contacts-list/calls/calendar?ids=). */
function goToCallCalendar() {
  const ids = selectedRegisteredUserIds.value;
  if (!ids.length) {
    if (selectedGuestCount.value > 0) {
      ElMessage.warning(t('contacts.conference.bulk.guestsExcluded'));
    } else {
      ElMessage.warning(t('contacts.calls.selectForCall'));
    }
    return;
  }
  if (ids.length > 3) {
    ElMessage.warning(t('contacts.calls.maxThree'));
    return;
  }
  if (selectedGuestCount.value > 0) {
    ElMessage.info(t('contacts.conference.bulk.guestsExcluded'));
  }
  // TZ_CALL_SYSTEM: 1 → 1:1, 2–3 → multi, всегда через календарь слотов
  router.push({
    name: 'contacts-calls-calendar',
    query: { ids: ids.join(',') },
  });
}

function goToSiteParserPage() {
  if (!selectedRegisteredUserIds.value.length) {
    if (selectedGuestCount.value > 0) {
      ElMessage.warning(t('contacts.parser.guestsExcluded'));
    } else {
      ElMessage.warning(t('contacts.parser.selectForParser'));
    }
    return;
  }
  if (selectedGuestCount.value > 0) {
    ElMessage.info(t('contacts.parser.guestsExcluded'));
  }
  // ids в sessionStorage: длинный ?ids= в URL обрезается браузером при больших выборках
  const ids = selectedRegisteredUserIds.value;
  sessionStorage.setItem('contactSiteParserIds', ids.join(','));
  router.push({
    name: 'ai-site-parser-settings',
    query: ids.length <= 80 ? { ids: ids.join(',') } : {}
  });
}

/** Список последних прогонов — без выбора контактов. */
function goToParserRunsPage() {
  router.push({ name: 'ai-site-parser-settings', hash: '#parser-runs' });
}

async function openBulkTagsDialog() {
  if (!selectedRegisteredUserIds.value.length) {
    if (selectedGuestCount.value > 0) {
      ElMessage.warning(t('contacts.guestsExcludedFromTags'));
    } else {
      ElMessage.warning(t('contacts.selectForTags'));
    }
    return;
  }
  if (selectedGuestCount.value > 0) {
    ElMessage.info(t('contacts.guestsExcludedFromTags'));
  }

  bulkSelectedTagIds.value = [];
  bulkTagsDialogVisible.value = true;

  if (!availableTags.value.length) {
    await loadAvailableTags();
  }
}

async function applyBulkTags() {
  if (!selectedRegisteredUserIds.value.length || !bulkSelectedTagIds.value.length) {
    return;
  }

  bulkTagsLoading.value = true;
  try {
    if (usePersonalTags.value) {
      await contactsService.addMyTagsToContactsBulk(
        selectedRegisteredUserIds.value,
        bulkSelectedTagIds.value
      );
    } else {
      await contactsService.addTagsToContactsBulk(
        selectedRegisteredUserIds.value,
        bulkSelectedTagIds.value
      );
    }
    ElMessage.success(t('contacts.bulkAddTagsSuccess', {
      users: selectedRegisteredUserIds.value.length,
      tags: bulkSelectedTagIds.value.length
    }));
    bulkTagsDialogVisible.value = false;
    bulkSelectedTagIds.value = [];
    await loadContactsPage();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.bulkAddTagsError'));
  } finally {
    bulkTagsLoading.value = false;
  }
}

async function applyBulkRemoveTags() {
  if (!selectedRegisteredUserIds.value.length || !bulkSelectedTagIds.value.length) {
    return;
  }

  try {
    await ElMessageBox.confirm(
      t('contacts.bulkRemoveTagsConfirm', {
        users: selectedRegisteredUserIds.value.length,
        tags: bulkSelectedTagIds.value.length
      }),
      t('contacts.bulkRemoveTagsConfirmTitle'),
      { type: 'warning' }
    );
  } catch {
    return;
  }

  bulkTagsLoading.value = true;
  try {
    if (usePersonalTags.value) {
      await contactsService.removeMyTagsFromContactsBulk(
        selectedRegisteredUserIds.value,
        bulkSelectedTagIds.value
      );
    } else {
      await contactsService.removeTagsFromContactsBulk(
        selectedRegisteredUserIds.value,
        bulkSelectedTagIds.value
      );
    }
    ElMessage.success(t('contacts.bulkRemoveTagsSuccess', {
      users: selectedRegisteredUserIds.value.length,
      tags: bulkSelectedTagIds.value.length
    }));
    bulkTagsDialogVisible.value = false;
    bulkSelectedTagIds.value = [];
    await loadContactsPage();
  } catch (error) {
    ElMessage.error(error?.response?.data?.error || t('contacts.bulkRemoveTagsError'));
  } finally {
    bulkTagsLoading.value = false;
  }
}

async function deleteSelected() {
  if (!selectedIdsForActions.value.length) return;
  const ids = [...selectedIdsForActions.value];
  try {
    await ElMessageBox.confirm(
      t('contacts.confirmDelete', { count: ids.length }),
      t('contacts.confirmDeleteTitle'),
      { type: 'warning' }
    );
  } catch {
    return;
  }

  let deleted = 0;
  let failed = 0;
  suppressContactsWsReload.value = true;
  try {
    for (let i = 0; i < ids.length; i += BULK_DELETE_CHUNK) {
      const chunk = ids.slice(i, i + BULK_DELETE_CHUNK);
      try {
        const result = await contactsService.deleteContactsBulk(chunk);
        deleted += Number(result?.deleted) || 0;
      } catch {
        failed += chunk.length;
      }
    }
    if (deleted > 0) {
      ElMessage.success(t('contacts.deletedCount', { deleted, failed }));
    } else {
      ElMessage.error(t('contacts.deleteConfirm.deleteError'));
    }
    clearSelection();
    await loadContactsPage();
  } catch (e) {
    ElMessage.error(e?.response?.data?.error || e?.message || t('contacts.deleteConfirm.deleteError'));
  } finally {
    suppressContactsWsReload.value = false;
  }
}

async function deleteMessagesSelected() {
  if (!selectedIdsForActions.value.length) return;
  try {
    await ElMessageBox.confirm(
      t('contacts.confirmDeleteMessages', { count: selectedIdsForActions.value.length }),
      t('contacts.confirmDeleteMessagesTitle'),
      { type: 'warning' }
    );
    
    let deletedMessages = 0;
    let deletedConversations = 0;
    
    for (const id of selectedIdsForActions.value) {
      try {
        const result = await messagesService.deleteMessagesHistory(id);
        if (result.success) {
          deletedMessages += result.deletedMessages || 0;
          deletedConversations += result.deletedConversations || 0;
        }
      } catch (error) {
        // console.error(`Ошибка при удалении сообщений для контакта ${id}:`, error);
      }
    }
    
    ElMessage.success(t('contacts.deletedMessages', { messages: deletedMessages, conversations: deletedConversations }));
    clearSelection();
  } catch (e) {
    // Отмена
  }
}
</script>

<style scoped>
.contacts-section {
  width: 100%;
}

.contacts-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.contacts-toolbar--primary {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--color-border);
}

.contacts-toolbar--context {
  padding: 12px 16px;
  background: color-mix(in srgb, var(--color-primary) 8%, white);
  border: 1px solid color-mix(in srgb, var(--color-primary) 30%, white);
  border-radius: var(--block-radius);
  margin-bottom: 16px;
}

.contacts-toolbar--context .selection-info {
  margin-right: 8px;
  font-weight: 600;
  color: var(--color-primary-dark);
  white-space: nowrap;
}

.contacts-calendar-date {
  width: 180px;
}

.toolbar-group-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.contacts-toolbar--context .toolbar-group-actions {
  flex: 1;
}

.selection-info {
  font-weight: 600;
  color: var(--color-primary);
  white-space: nowrap;
}

.filters-form {
  background: var(--color-light);
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  padding: var(--spacing-md) var(--spacing-lg);
  margin-bottom: var(--spacing-lg);
  display: flex;
  flex-direction: column;
  gap: 0;
}

.filters-form :deep(.el-form-item) {
  margin-bottom: 0;
  margin-right: 0;
  width: 100%;
  min-width: 0;
}

.filters-form :deep(.el-form-item__content) {
  width: 100%;
  min-width: 0;
}

.filters-row {
  display: grid;
  align-items: end;
  gap: 12px 16px;
  width: 100%;
}

.filters-row--primary {
  grid-template-columns: minmax(180px, 2fr) minmax(120px, 1fr) auto;
}

.filters-row--compact {
  grid-template-columns: 1fr;
}

.contacts-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  margin-bottom: var(--spacing-md);
  padding: 10px 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  background: var(--color-white);
}

.contacts-pagination__size {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.contacts-pagination__label {
  font-size: var(--font-size-sm);
  color: var(--color-grey);
  white-space: nowrap;
}

.contacts-pagination__select {
  width: 110px;
}

.contacts-pagination__all-hint {
  margin: 0;
  flex: 1 1 220px;
  font-size: var(--font-size-sm);
  color: var(--color-text);
  line-height: 1.35;
}

.contacts-scroll-sentinel {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 12px;
  font-size: var(--font-size-sm);
  color: var(--color-grey);
}

.contacts-pagination__summary {
  font-size: var(--font-size-sm);
  color: var(--color-grey);
}

.contacts-pagination :deep(.el-pagination) {
  flex-wrap: wrap;
  justify-content: flex-end;
}

.filters-form :deep(.el-form-item__label) {
  line-height: 1.3;
  white-space: normal;
  word-break: break-word;
}

.filters-row--advanced {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--color-grey-light);
  align-items: start;
}

.filter-field {
  width: 100%;
}

.filter-field.filter-new-messages__date,
.filters-form :deep(.filter-field.el-date-editor) {
  width: 100%;
}

.filter-new-messages {
  align-self: start;
}

.filter-new-messages__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.filter-search {
  min-width: 0;
}

.filter-tags {
  max-width: none;
}

.filters-actions {
  justify-self: end;
}

.filters-actions :deep(.el-form-item__label) {
  color: transparent;
  user-select: none;
}

.filters-actions :deep(.el-form-item__content) {
  width: auto;
}

.filters-actions-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.filters-active-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-left: 6px;
  border-radius: 50%;
  background: var(--color-primary);
  vertical-align: middle;
}

.table-card {
  border: 1px solid var(--color-border);
  border-radius: var(--block-radius);
  background: var(--color-white);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}

.table-scroll-wrapper {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.contact-table {
  width: 100%;
  min-width: 720px;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: var(--font-size-md);
}

.contact-table thead th {
  background: var(--color-light);
  font-weight: 600;
  font-size: var(--font-size-sm);
  color: var(--color-dark);
  padding: 10px 12px;
  border-bottom: 2px solid var(--color-border);
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
}

.resizable-th {
  position: relative;
}

.th-label {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 6px;
}

.col-resize-handle {
  position: absolute;
  top: 0;
  right: 0;
  width: 8px;
  height: 100%;
  cursor: col-resize;
  z-index: 2;
  touch-action: none;
}

.col-resize-handle::after {
  content: '';
  position: absolute;
  top: 20%;
  right: 3px;
  width: 2px;
  height: 60%;
  border-radius: 1px;
  background: transparent;
  transition: background var(--transition-fast);
}

.col-resize-handle:hover::after,
.contact-table.is-resizing .col-resize-handle::after {
  background: var(--color-primary);
}

.contact-table tbody tr {
  transition: background var(--transition-fast);
}

.contact-table tbody tr:nth-child(even) {
  background: var(--color-light);
}

.contact-row {
  cursor: pointer;
}

.contact-table tbody tr:hover {
  background: color-mix(in srgb, var(--color-primary) 8%, white);
}

.contact-table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-grey-light);
  vertical-align: middle;
  word-break: break-word;
  overflow: hidden;
  text-overflow: ellipsis;
}

.col-checkbox {
  text-align: center;
}

.col-checkbox .th-label {
  padding-right: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.contact-checkbox {
  appearance: none;
  -webkit-appearance: none;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 2px solid color-mix(in srgb, var(--color-primary) 45%, #94a3b8);
  border-radius: 4px;
  background: #fff;
  cursor: pointer;
  display: inline-grid;
  place-content: center;
  vertical-align: middle;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.contact-checkbox::before {
  content: '';
  width: 10px;
  height: 10px;
  transform: scale(0);
  transition: transform 0.12s ease;
  clip-path: polygon(14% 44%, 0 65%, 50% 100%, 100% 16%, 80% 0, 43% 62%);
  background: #fff;
}

.contact-checkbox:checked {
  background: var(--color-primary);
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 22%, transparent);
}

.contact-checkbox:checked::before {
  transform: scale(1);
}

.contact-checkbox:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--color-primary) 55%, transparent);
  outline-offset: 2px;
}

.contact-checkbox:indeterminate {
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.contact-checkbox:indeterminate::before {
  transform: scale(1);
  clip-path: inset(40% 15% 40% 15%);
}

.col-id,
.col-type,
.col-date,
.col-event-at {
  white-space: nowrap;
}

.col-name,
.col-email,
.col-phone,
.col-telegram,
.col-wallet,
.col-tags,
.col-languages {
  min-width: 0;
}

.col-settings {
  text-align: center;
  padding: 6px 8px;
  white-space: nowrap;
}

.columns-menu-btn {
  font-size: var(--font-size-sm);
}

.columns-menu__title {
  margin: 0 0 10px;
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--color-dark);
}

.columns-menu__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
}

.columns-menu__reset {
  margin-top: 10px;
}

.copyable-cell {
  cursor: pointer;
}

.copyable-cell:hover {
  color: var(--color-primary-dark);
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
}

.personal-field {
  cursor: pointer;
  color: var(--color-grey);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.personal-field--revealed {
  color: var(--color-dark);
  word-break: break-all;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  user-select: text;
}

.personal-field:not(.personal-field--revealed):hover {
  color: var(--color-primary-dark);
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
}

.loading-row {
  text-align: center;
  padding: 24px;
  color: var(--color-grey);
}

.new-contact-row {
  background: color-mix(in srgb, var(--color-primary) 12%, white) !important;
}

.new-contact-row:hover {
  background: color-mix(in srgb, var(--color-primary) 20%, white) !important;
}

.admin-badge {
  background: color-mix(in srgb, var(--color-secondary) 15%, white);
  color: var(--color-secondary);
  padding: 2px 8px;
  border-radius: 12px;
  font-size: var(--font-size-xs);
}

.editor-badge {
  background: color-mix(in srgb, #16a34a 14%, white);
  color: #15803d;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: var(--font-size-xs);
  font-weight: 600;
}

.contact-row--editor > td:first-child {
  box-shadow: inset 3px 0 0 #16a34a;
}

.readonly-badge {
  background: color-mix(in srgb, var(--color-primary) 12%, white);
  color: var(--color-primary-dark);
  padding: 2px 8px;
  border-radius: 12px;
  font-size: var(--font-size-xs);
  font-weight: 500;
}

.user-badge {
  background: var(--color-light);
  color: var(--color-grey);
  padding: 2px 8px;
  border-radius: 12px;
  font-size: var(--font-size-xs);
  font-weight: 500;
}

.notification-badge {
  margin-left: 8px;
}

.bulk-tags-hint {
  margin: 0 0 12px;
  color: var(--color-grey);
  line-height: 1.5;
}

.bulk-tags-select {
  width: 100%;
}

@media (max-width: 768px) {
  .filters-row--primary,
  .filters-row--advanced {
    grid-template-columns: 1fr;
  }

  .contacts-pagination {
    flex-direction: column;
    align-items: stretch;
  }

  .contacts-pagination :deep(.el-pagination) {
    justify-content: center;
  }

  .filters-actions {
    justify-self: stretch;
  }

  .filters-actions-buttons {
    justify-content: flex-start;
  }

}

@media (max-width: 768px) {
  .contacts-toolbar {
    gap: 12px;
  }

  .contacts-toolbar--context {
    flex-direction: column;
    align-items: flex-start;
  }

  .contact-table {
    min-width: 640px;
    font-size: var(--font-size-sm);
  }

  .contact-table th,
  .contact-table td {
    padding: 8px;
  }
}

/* TZ package C: bp normalized */

/* TZ package C */
.table-scroll-wrapper { max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
</style> 