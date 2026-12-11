<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->
<template>
  <div
    class="work"
    :class="{ 'work--preview': preview, 'work--embedded': showAiToggle || hideComposer }"
    @click="onShellClick"
  >
    <header class="work__top">
      <div class="work__top-inner">
      <div class="work__tools">
      <button
        type="button"
        class="work__nav work__nav--ico"
        :class="{ 'is-on': pane === 'home' && !hasThread }"
        :title="t('content.media.agent.newTask')"
        :aria-label="t('content.media.agent.newTask')"
        @click="newTask"
      >
        <svg class="work__ico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      <div class="work__menu" @click.stop @keydown.esc="recentOpen = false">
        <button
          type="button"
          class="work__nav work__nav--ico"
          :class="{ 'is-on': recentOpen }"
          :title="t('content.media.agent.recent')"
          :aria-label="t('content.media.agent.recent')"
          :aria-expanded="recentOpen"
          @click="toggleRecent"
        >
          <svg class="work__ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H8l-4 3V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />
          </svg>
          <span v-if="sessionsWithHistory.length" class="work__dot">{{ sessionsWithHistory.length }}</span>
        </button>
        <div v-if="recentOpen" class="work__drop work__drop--recent">
      <input
        v-model="chatQuery"
        type="search"
        class="chat-search"
        :placeholder="t('content.media.agent.chatSearch')"
        :aria-label="t('content.media.agent.chatSearch')"
        @input="onChatSearch"
        @keydown.esc.prevent="clearChatSearch"
      >
      <template v-if="chatQuery.trim().length >= 2">
        <p v-if="chatSearching" class="chat-search__hint">{{ t('content.media.agent.chatSearching') }}</p>
        <p v-else-if="chatSearchError" class="chat-search__hint chat-search__hint--error">{{ chatSearchError }}</p>
        <p v-else-if="!chatHits.length" class="chat-search__hint">{{ t('content.media.agent.chatSearchEmpty') }}</p>
        <button
          v-for="hit in chatSearching ? [] : chatHits"
          :key="hit.id"
          type="button"
          class="chat-hit"
          :class="{ 'is-on': hit.id === activeId && pane === 'home' }"
          @click="pickRecent(() => openFoundChat(hit))"
        >
          <span class="chat-hit__title">{{ hit.title || t('content.media.agent.chatUntitled') }}</span>
          <span class="chat-hit__date">
            {{ formatHitDate(hit.updatedAt) }}<template v-if="hit.archived"> · {{ t('content.media.agent.chatArchived') }}</template>
          </span>
          <span v-for="sn in hit.snippets.slice(0, 2)" :key="sn.index" class="chat-hit__snip">{{ sn.text }}</span>
        </button>
      </template>
      <template v-else>
      <p v-if="!sessionsWithHistory.length" class="chat-search__hint">{{ t('content.media.agent.recentEmpty') }}</p>
      <div
        v-for="s in sessionsWithHistory"
        :key="s.id"
        class="work__task"
        :class="{ 'is-on': s.id === activeId && pane === 'home' }"
        role="button"
        tabindex="0"
        @click="pickRecent(() => openSession(s.id))"
        @keydown.enter.prevent="pickRecent(() => openSession(s.id))"
      >
        <span class="work__task-main">
          <span class="work__task-title">{{ s.title }}</span>
          <span class="work__task-date">{{ formatCreatedAt(s.createdAt || s.updatedAt) }}</span>
        </span>
        <button
          type="button"
          class="work__task-del"
          :title="t('content.media.agent.deleteTask')"
          @click.stop.prevent="deleteSession(s.id)"
        >
          <UiGlyph name="times" :size="12" />
        </button>
      </div>
      </template>
        </div>
      </div>

      <div class="work__menu" @click.stop @keydown.esc="sectionsOpen = false">
        <button
          type="button"
          class="work__nav work__nav--ico"
          :class="{ 'is-on': sectionsOpen || currentSection }"
          :title="currentSection ? t(currentSection.label) : t('content.media.agent.sectionsMenu')"
          :aria-label="currentSection ? t(currentSection.label) : t('content.media.agent.sectionsMenu')"
          :aria-expanded="sectionsOpen"
          @click="toggleSections"
        >
          <svg class="work__ico" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
            <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
            <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
            <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
          </svg>
          <span v-if="scheduleUnread" class="work__dot">{{ scheduleUnread }}</span>
        </button>
        <div v-if="sectionsOpen" class="work__drop">
          <button
            v-for="item in SECTIONS"
            :key="item.id"
            type="button"
            class="work__nav"
            :class="{ 'is-on': pane === item.id }"
            @click="openSection(item.id)"
          >
            {{ t(item.label) }}
            <span v-if="item.id === 'schedules' && scheduleUnread" class="work__badge">{{ scheduleUnread }}</span>
          </button>
          <button
            v-if="canManageSettings"
            type="button"
            class="work__nav"
            @click="goOrchestratorSettings()"
          >
            {{ t('settings.ai.orchestrator.title') }}
          </button>
        </div>
      </div>
      </div>

      <button
        v-if="showAiToggle"
        type="button"
        class="work__ai"
        :class="{ 'is-on': aiActive }"
        :title="t('chat.aiOrchestratorToggle')"
        @click="$emit('toggle-ai')"
      >
        AI
      </button>
      </div>
    </header>

    <section class="work__main">
      <template v-if="pane === 'home'">
        <div v-if="!hasThread" class="home">
          <MediaAgentComposer
            v-if="!hideComposer"
            v-model="draft"
            :mentions="pendingMentions"
            :plan-mode="planMode"
            :models="leadModels"
            :lead-model="current.leadModel || ''"
            :session-id="activeId || ''"
            :sending="sending"
            :pending-files="pendingFiles"
            :pending-drive="pendingDrive"
            :pending-csv="pendingCsv"
            :owner-label="ownerLabel"
            :can-pick-owner="false"
            :plus-open="plusOpen"
            :skill-open="skillOpen"
            :installed-skills="installedSkills"
            hero
            @send="send"
            @plus="togglePlus"
            @skills-menu="toggleSkillMenu"
            @add-files="fileRef?.click()"
            @add-csv="csvRef?.click()"
            @drive="drivePicker = true"
            @open-skills="goOrchestratorSettings('skills')"
            @use-skill="applySkill"
            @remove-file="removeFile"
            @remove-drive="removeDrive"
            @remove-csv="pendingCsv = null"
            @add-mention="addMention"
            @toggle-plan="togglePlanMode"
            @pick-model="pickModel"
            @remove-mention="(i) => pendingMentions.splice(i, 1)"
            @skills-page="goOrchestratorSettings('skills')"
            @pick-owner="ownerOpen = true"
          />
        </div>

        <div v-else class="thread-wrap">
          <section v-if="activePlan.length" class="lead-plan">
            <strong>{{ t('content.media.agent.leadPlanTitle') }}</strong>
            <ul>
              <li
                v-for="item in activePlan"
                :key="item.id"
                class="lead-plan__item"
                :class="`lead-plan__item--${item.status}`"
              >{{ item.text }}</li>
            </ul>
          </section>
          <div ref="threadRef" class="thread">
            <article
              v-for="m in current.messages"
              :key="m.id"
              class="msg"
              :class="`msg--${m.role}`"
            >
              <div v-if="m.role === 'user' && edit?.id === m.id" class="msg-edit">
                <textarea
                  v-model="edit.text"
                  class="msg-edit__text"
                  rows="3"
                  :disabled="edit.busy"
                  @keydown.esc.prevent="cancelEdit"
                  @keydown.enter.ctrl.exact.prevent="submitEdit"
                  @keydown.enter.meta.exact.prevent="submitEdit"
                />
                <p v-if="edit.loading" class="msg-edit__hint">{{ t('content.media.agent.editLoading') }}</p>
                <div v-else-if="editRevertItems.length" class="msg-edit__revert">
                  <label class="msg-edit__check">
                    <input v-model="edit.revert" type="checkbox" :disabled="edit.busy">
                    {{ t('content.media.agent.editRevert') }}
                  </label>
                  <ul class="lead-undo__list" :class="{ 'msg-edit__off': !edit.revert }">
                    <li
                      v-for="(item, ii) in editRevertItems"
                      :key="ii"
                      :class="`lead-undo__item--${item.action}`"
                    >
                      <span class="lead-undo__mark">{{ t(`content.media.agent.undoAction.${item.action}`) }}</span>
                      {{ item.label }}
                    </li>
                  </ul>
                </div>
                <p class="msg-edit__hint">{{ t('content.media.agent.editHint') }}</p>
                <p v-if="edit.error" class="lead-undo__error">{{ edit.error }}</p>
                <div class="lead-approve__btns">
                  <button
                    type="button"
                    class="lead-approve__yes"
                    :disabled="edit.busy || edit.loading || edit.blocked || !edit.text.trim()"
                    @click="submitEdit"
                  >{{ t('content.media.agent.editSend') }}</button>
                  <button
                    type="button"
                    class="lead-approve__no"
                    :disabled="edit.busy"
                    @click="cancelEdit"
                  >{{ t('content.media.agent.editCancel') }}</button>
                </div>
              </div>
              <div v-else-if="m.role === 'user'" class="msg__pill">
                {{ m.text }}
                <div v-if="m.attachments?.length" class="msg__atts">
                  <span class="msg__atts-title">{{ t('content.media.agent.leadUserAttachments') }}</span>
                  <div class="thumbs msg__atts-thumbs">
                    <button
                      v-for="(att, ai) in m.attachments"
                      :key="att.url || att.name || ai"
                      type="button"
                      class="thumb"
                      :title="att.name || ''"
                      @click="selectPreview({ kind: att.kind || 'image', url: att.url, name: att.name || '' })"
                    >
                      <img :src="att.url" alt="">
                    </button>
                  </div>
                </div>
                <span v-if="m.mentions?.length" class="msg__mentions">
                  <span v-for="link in m.mentions" :key="`${link.kind}-${link.id}`" class="msg__mention">
                    {{ t(`content.media.agent.mentionKind.${link.kind}`) }}: {{ link.label }}
                  </span>
                </span>
                <span v-if="m.revertNote" class="msg__revert-note">{{ m.revertNote }}</span>
                <span v-if="m.origin === 'schedule'" class="msg__revert-note">{{ t('content.media.agent.schedFromTimer') }}</span>
              </div>
              <button
                v-if="m.role === 'user' && edit?.id !== m.id && !sending"
                type="button"
                class="msg__edit"
                :title="t('content.media.agent.editOpen')"
                :aria-label="t('content.media.agent.editOpen')"
                @click="startEdit(m)"
              >✎</button>
              <div v-if="m.role !== 'user'" class="msg__body">
                <template v-if="!m.leadJobId">
                <p v-for="(para, i) in splitParas(m.text)" :key="i">{{ para }}</p>
                </template>
                <p v-if="m.askLabel">{{ m.askLabel }}</p>
                <ul v-if="m.bullets?.length">
                  <li v-for="(b, i) in m.bullets" :key="i">{{ b }}</li>
                </ul>
                <p v-if="m.closing">{{ m.closing }}</p>
                <div v-if="m.leadJobId" class="lead-flow">
                  <ol v-if="leadTimeline(m).length" class="lead-flow__list">
                    <li
                      v-for="item in leadTimeline(m)"
                      :key="item.key"
                      :class="item.step ? ['lead-steps__item', `lead-steps__item--${item.step.status}`, { 'lead-steps__item--sub': item.step.agent }] : ['lead-flow__note', { 'lead-flow__note--user': item.user, 'is-pending': item.pending }]"
                    >
                      <template v-if="item.step">
                        <span v-if="item.step.agent" class="lead-steps__agent">{{ leadAgentLabel(item.step.agent) }}</span>
                        <span class="lead-steps__tool">{{ leadToolLabel(item.step.tool) }}</span>
                        <span class="lead-steps__sum">{{ item.step.summary }}</span>
                      </template>
                      <template v-else>
                        <b v-if="item.user" class="lead-flow__you">{{ t('content.media.agent.leadYou') }}:</b>
                        {{ item.note }}
                      </template>
                    </li>
                  </ol>
                  <p v-if="m.leadLive" class="lead-flow__live">{{ m.leadLive }}</p>
                  <template v-if="leadReplyVisible(m)">
                    <p v-for="(para, i) in splitParas(m.text)" :key="`r${i}`">{{ para }}</p>
                  </template>
                  <p v-if="m.status === 'generating' && !m.leadLive" class="lead-flow__working">
                    {{ t('content.media.agent.leadWorking') }}
                  </p>
                  <div v-if="m.status === 'generating' || m.leadCanContinue" class="lead-flow__btns">
                  <button
                      v-if="m.status === 'generating'"
                    type="button"
                      class="lead-flow__stop"
                      @click="stopLead"
                    >{{ t('content.media.agent.leadStop') }}</button>
                  <button
                      v-if="m.leadCanContinue && m.status !== 'generating'"
                    type="button"
                      class="lead-flow__continue"
                    :disabled="sending"
                      @click="continueLead(m)"
                    >{{ t('content.media.agent.leadContinue') }}</button>
                  </div>
                </div>
                <div v-else-if="m.leadSteps?.length" class="lead-steps">
                  <strong>{{ t('content.media.agent.leadStepsTitle') }}</strong>
                  <ol>
                    <li
                      v-for="st in m.leadSteps"
                      :key="st.id"
                      class="lead-steps__item"
                      :class="[`lead-steps__item--${st.status}`, { 'lead-steps__item--sub': st.agent }]"
                    >
                      <span v-if="st.agent" class="lead-steps__agent">{{ leadAgentLabel(st.agent) }}</span>
                      <span class="lead-steps__tool">{{ leadToolLabel(st.tool) }}</span>
                      <span class="lead-steps__sum">{{ st.summary }}</span>
                    </li>
                  </ol>
                </div>
                <div v-if="m.leadApproval" class="lead-approve">
                  <p class="lead-approve__title">
                    {{ t('content.media.agent.leadApproveTitle', { tool: leadToolLabel(m.leadApproval.tool) }) }}
                  </p>
                  <div v-if="m.leadApproval.preview" class="lead-diff">
                    <p class="lead-diff__target">{{ m.leadApproval.preview.target }}</p>
                    <p v-if="m.leadApproval.preview.published" class="lead-diff__warn">
                      {{ t('content.media.agent.leadDiffPublished') }}
                    </p>
                    <p v-if="m.leadApproval.preview.note" class="lead-diff__note">{{ m.leadApproval.preview.note }}</p>
                    <div
                      v-for="(c, ci) in m.leadApproval.preview.changes || []"
                      :key="ci"
                      class="lead-diff__row"
                    >
                      <span class="lead-diff__field">{{ c.field }}</span>
                      <span v-if="c.before" class="lead-diff__before">{{ c.before }}</span>
                      <span v-if="c.after" class="lead-diff__after">{{ c.after }}</span>
                      <span v-else class="lead-diff__gone">{{ t('content.media.agent.leadDiffRemoved') }}</span>
                    </div>
                  </div>
                  <pre v-else class="lead-approve__args">{{ formatLeadArgs(m.leadApproval.args) }}</pre>
                  <div class="lead-approve__btns">
                  <button
                    type="button"
                      class="lead-approve__yes"
                      :disabled="sending"
                      @click="decideLead(m, 'approve')"
                    >{{ t('content.media.agent.leadApprove') }}</button>
                  <button
                      v-if="m.leadApproval.can_approve_all"
                    type="button"
                      class="lead-approve__all"
                    :disabled="sending"
                      @click="decideLead(m, 'approve_all')"
                    >{{ t('content.media.agent.leadApproveAll') }}</button>
                  <button
                    type="button"
                      class="lead-approve__no"
                    :disabled="sending"
                      @click="decideLead(m, 'reject')"
                    >{{ t('content.media.agent.leadReject') }}</button>
                </div>
                </div>
                <p v-if="m.leadUsage?.calls" class="lead-cost">{{ usageLine(m.leadUsage) }}</p>
                <div
                  v-if="m.leadMode === 'plan' && m.leadStatus === 'done' && planItems(m).length"
                  class="lead-plan-run"
                >
                  <p class="lead-plan-run__hint">{{ t('content.media.agent.planSkipHint') }}</p>
                  <ul>
                    <li v-for="item in planItems(m)" :key="item.id">
                      <label :class="{ 'lead-plan-run__skip': (m.planSkip || []).includes(item.id) }">
                      <input
                          type="checkbox"
                          :checked="!(m.planSkip || []).includes(item.id)"
                          :disabled="m.planRun || sending"
                          @change="togglePlanItem(m, item.id)"
                        >
                        {{ item.text }}
                    </label>
                    </li>
                  </ul>
                  <button
                    v-if="!m.planRun"
                    type="button"
                    class="lead-approve__yes"
                    :disabled="sending || planItems(m).every((item) => (m.planSkip || []).includes(item.id))"
                    @click="runPlan(m)"
                  >{{ t('content.media.agent.runPlan') }}</button>
                  <p v-else class="lead-plan-run__hint">{{ t('content.media.agent.planStarted') }}</p>
                </div>
                <div v-if="m.leadJobId && (m.leadUndo?.can || m.leadUndo?.results)" class="lead-undo">
                  <template v-if="m.leadUndo.results">
                    <p class="lead-undo__title">{{ t('content.media.agent.undoDone') }}</p>
                    <ul class="lead-undo__list">
                      <li
                        v-for="(row, ri) in m.leadUndo.results"
                        :key="ri"
                        :class="`lead-undo__item--${row.status}`"
                      >
                        <span class="lead-undo__mark">{{ t(`content.media.agent.undoStatus.${row.status}`) }}</span>
                        {{ row.label }}<template v-if="row.reason"> — {{ row.reason }}</template>
                      </li>
                    </ul>
                  </template>
                  <template v-else-if="undoPlans[m.leadJobId]">
                    <p class="lead-undo__title">{{ t('content.media.agent.undoConfirm') }}</p>
                    <ul class="lead-undo__list">
                      <li
                        v-for="(item, ii) in undoPlans[m.leadJobId]"
                        :key="ii"
                        :class="`lead-undo__item--${item.action}`"
                      >
                        <span class="lead-undo__mark">{{ t(`content.media.agent.undoAction.${item.action}`) }}</span>
                        {{ item.label }}
                      </li>
                    </ul>
                    <div class="lead-approve__btns">
                  <button
                    type="button"
                        class="lead-approve__yes"
                        :disabled="undoBusy"
                        @click="confirmUndo(m)"
                      >{{ t('content.media.agent.undoYes') }}</button>
                  <button
                    type="button"
                        class="lead-approve__no"
                        :disabled="undoBusy"
                        @click="cancelUndo(m)"
                      >{{ t('content.media.agent.undoNo') }}</button>
                    </div>
                  </template>
                  <button
                    v-else
                    type="button"
                    class="lead-undo__open"
                    :disabled="undoBusy || sending"
                    @click="openUndo(m)"
                  >{{ t('content.media.agent.undoOpen') }}</button>
                  <p v-if="undoError[m.leadJobId]" class="lead-undo__error">{{ undoError[m.leadJobId] }}</p>
                </div>
                <div v-if="m.leadQuestion" class="lead-ask">
                  <p class="lead-ask__title">{{ m.leadQuestion.text }}</p>
                  <div v-if="leadAskOptions(m).length" class="lead-ask__opts">
                  <button
                      v-for="opt in leadAskOptions(m)"
                      :key="opt.id"
                    type="button"
                      class="lead-ask__opt"
                      :class="{ 'is-on': askPicked(m).includes(opt.id) }"
                    :disabled="sending"
                      @click="pickAnswer(m, opt)"
                    >{{ opt.label }}</button>
                  </div>
                  <button
                    v-if="m.leadQuestion.allow_multiple"
                    type="button"
                    class="lead-ask__send"
                    :disabled="sending || !askPicked(m).length"
                    @click="answerLead(m, askPicked(m))"
                  >{{ t('content.media.agent.leadAskSend') }}</button>
                  <p class="lead-ask__hint">{{ t('content.media.agent.leadAskHint') }}</p>
                </div>
                <div v-if="m.sources?.length" class="sources">
                  <strong>{{ t('content.media.agent.sourcesTitle') }}</strong>
                  <p class="sources__hint">{{ t('content.media.agent.sourcesHint') }}</p>
                  <ul>
                    <li v-for="(src, si) in m.sources" :key="src.url || si">
                      <span class="sources__sys">{{ src.system }}</span>
                      <a
                        v-if="src.url"
                        :href="src.url"
                        target="_blank"
                        rel="noopener noreferrer"
                      >{{ src.title || src.url }}</a>
                      <span v-else>{{ src.title || t('content.media.agent.sourcesKnowledge') }}</span>
                      <time v-if="src.fetched_at">{{ formatSourceDate(src.fetched_at) }}</time>
                    </li>
                  </ul>
                </div>
                <div v-if="m.leadRefs?.length" class="lead-refs">
                  <span class="lead-refs__title">{{ t('content.media.agent.leadRefsTitle') }}</span>
                  <div class="thumbs">
                  <button
                      v-for="(r, i) in m.leadRefs"
                      :key="r.url"
                    type="button"
                      class="thumb lead-refs__item"
                      :title="r.source_host"
                      @click="selectPreview({ kind: 'image', url: r.url, name: r.source_host })"
                    >
                      <img :src="r.url" alt="">
                      <em class="lead-refs__num">{{ i + 1 }}</em>
                    </button>
                  </div>
                </div>
                <div v-if="m.previews?.length" class="thumbs">
                  <button
                    v-for="p in m.previews"
                    :key="p.url"
                    type="button"
                    class="thumb"
                    @click="selectPreview(p)"
                  >
                    <img v-if="p.kind !== 'video'" :src="p.url" alt="">
                    <span v-else><UiGlyph name="play" :size="18" /></span>
                  </button>
                </div>
                <MediaAgentBatchPanel
                  v-if="m.batch?.id"
                  :batch="m.batch"
                  @update:batch="(b) => onBatchUpdate(m.id, b)"
                  @preview="selectPreview"
                />
                <p v-if="m.status === 'error'" class="status status--err">{{ m.error }}</p>
              </div>
            </article>
          </div>
          <MediaAgentComposer
            v-if="!hideComposer"
            v-model="draft"
            :mentions="pendingMentions"
            :plan-mode="planMode"
            :models="leadModels"
            :lead-model="current.leadModel || ''"
            :session-id="activeId || ''"
            :sending="sending"
            :pending-files="pendingFiles"
            :pending-drive="pendingDrive"
            :pending-csv="pendingCsv"
            :owner-label="ownerLabel"
            :can-pick-owner="false"
            :plus-open="plusOpen"
            :skill-open="skillOpen"
            :installed-skills="installedSkills"
            @send="send"
            @plus="togglePlus"
            @skills-menu="toggleSkillMenu"
            @add-files="fileRef?.click()"
            @add-csv="csvRef?.click()"
            @drive="drivePicker = true"
            @open-skills="goOrchestratorSettings('skills')"
            @use-skill="applySkill"
            @remove-file="removeFile"
            @remove-drive="removeDrive"
            @remove-csv="pendingCsv = null"
            @add-mention="addMention"
            @toggle-plan="togglePlanMode"
            @pick-model="pickModel"
            @remove-mention="(i) => pendingMentions.splice(i, 1)"
            @skills-page="goOrchestratorSettings('skills')"
            @pick-owner="ownerOpen = true"
          />
        </div>
      </template>

      <div v-else class="work__pane">
      <MediaAgentMemoryPane v-if="pane === 'memory'" />
      <MediaAgentSchedules
        v-else-if="pane === 'schedules'"
        :schedules="schedules"
        :loaded="schedulesLoaded"
        :error="schedulesError"
        :models="leadModels"
        @changed="loadSchedules"
        @open-chat="openScheduleChat"
      />
      <div v-else-if="pane === 'drive'" class="drive">
        <h2>{{ t('content.media.agent.drive') }}</h2>
        <p>{{ t('content.media.agent.driveLead') }}</p>
        <ContentMediaGrid mode="pick" @select="onDriveSelect" />
      </div>
      <div v-else-if="pane === 'jobs'" class="jobs">
        <h2>{{ t('content.media.agent.jobs') }}</h2>
        <p v-if="jobsError" class="jobs__error">{{ jobsError }}</p>
        <p v-else-if="!jobs.length">{{ t('content.media.agent.jobsEmpty') }}</p>
        <div v-for="job in jobs" :key="job.id" class="jobs__item">
        <button
          type="button"
          class="jobs__row"
            :aria-expanded="openJobId === job.id"
            @click="openJobId = openJobId === job.id ? '' : job.id"
          >
            <strong>{{ job.title || job.kind || job.id }}</strong>
            <span>
              <em class="jobs__status" :class="`jobs__status--${job.status}`">{{ jobStatusLabel(job.status) }}</em>
              <template v-if="job.updated_at"> · {{ formatJobTime(job.updated_at) }}</template>
              <template v-if="job.steps?.length"> · {{ t('content.media.agent.jobSteps', { n: job.steps.length }) }}</template>
            </span>
        </button>
          <div v-if="openJobId === job.id" class="jobs__detail">
            <p v-if="job.waiting_tool" class="jobs__waiting">
              {{ t('content.media.agent.jobWaiting', { tool: leadToolLabel(job.waiting_tool) }) }}
            </p>
            <p v-if="job.error" class="jobs__error">{{ t('content.media.agent.jobWhyFailed') }}: {{ job.error }}</p>
            <button
              v-if="job.kind === 'lead_run'"
              type="button"
              class="jobs__trace-btn"
              @click="toggleTrace(job.id)"
            >{{ traces[job.id] ? t('content.media.agent.traceHide') : t('content.media.agent.traceShow') }}</button>
            <div v-if="traces[job.id]" class="trace">
              <p class="trace__sum">{{ traceSummary(traces[job.id]) }}</p>
              <ol class="trace__steps">
                <li v-for="st in traces[job.id].steps" :key="st.id" :class="`trace__step--${st.status}`">
                  <span>{{ leadToolLabel(st.tool) }}</span>
                  <span class="trace__muted">{{ st.summary }}</span>
                  <em v-if="st.ms != null">{{ formatSec(st.ms) }}</em>
                </li>
              </ol>
              <details class="trace__msgs">
                <summary>{{ t('content.media.agent.traceMessages', { n: traces[job.id].messages.length }) }}</summary>
                <div
                  v-for="(msg, mi) in traces[job.id].messages"
                  :key="mi"
                  class="trace__msg"
                  :class="`trace__msg--${msg.role}`"
                >
                  <strong>{{ msg.role }}</strong>
                  <pre v-if="msg.content">{{ clipTrace(msg.content) }}</pre>
                  <pre v-for="tc in msg.tool_calls" :key="tc.id">→ {{ tc.name }} {{ clipTrace(tc.arguments) }}</pre>
                </div>
              </details>
            </div>
            <ol v-if="job.steps?.length && !traces[job.id]" class="lead-steps">
              <li
                v-for="st in job.steps"
                :key="st.id"
                class="lead-steps__item"
                :class="[`lead-steps__item--${st.status}`, { 'lead-steps__item--sub': st.agent }]"
              >
                <span v-if="st.agent" class="lead-steps__agent">{{ leadAgentLabel(st.agent) }}</span>
                <span class="lead-steps__tool">{{ leadToolLabel(st.tool) }}</span>
                <span class="lead-steps__sum">{{ st.summary }}</span>
              </li>
            </ol>
            <p v-else>{{ t('content.media.agent.jobNoSteps') }}</p>
          </div>
        </div>
      </div>
      </div>
    </section>

    <aside v-if="preview" class="preview">
      <header>
        <UiGlyph name="file" :size="14" />
        <span>{{ preview.name }}</span>
        <a :href="preview.url" :download="preview.name" :title="t('content.media.agent.download')">
          <UiGlyph name="download" :size="16" />
        </a>
        <button type="button" :title="t('content.media.agent.expand')" @click="expandPreview">
          <UiGlyph name="expand" :size="16" />
        </button>
        <button type="button" :title="t('common.close')" @click="preview = null">
          <UiGlyph name="times" :size="16" />
        </button>
      </header>
      <video
        v-if="preview.kind === 'video'"
        :src="preview.url"
        controls
        playsinline
      />
      <img v-else :src="preview.url" :alt="preview.name">
    </aside>

    <input
      ref="fileRef"
      type="file"
      accept="image/*,.csv,.tsv,.txt,.pdf,.xlsx,.xls"
      multiple
      class="work__hidden"
      @change="onFiles"
    >
    <input
      ref="csvRef"
      type="file"
      accept=".csv,text/csv,text/plain"
      class="work__hidden"
      @change="onCsv"
    >
    <div v-if="ownerOpen" class="owner-pick" @click.self="ownerOpen = false">
      <div class="owner-pick__card">
        <strong>{{ t('content.media.agent.ownerLabel') }}</strong>
        <input
          v-model="ownerQuery"
          type="search"
          :placeholder="t('content.media.agent.ownerSearch')"
          @input="searchOwners"
        >
        <button type="button" class="owner-pick__row" @click="pickOwner(sessionUserId)">
          {{ t('content.media.agent.ownerMe', { id: sessionUserId || '—' }) }}
        </button>
        <button
          v-for="hit in ownerHits"
          :key="hit.id"
          type="button"
          class="owner-pick__row"
          @click="pickOwner(hit.id)"
        >
          {{ hit.label }}
        </button>
      </div>
    </div>
    <ContentMediaPickerModal
      :open="drivePicker"
      kind="any"
      @cancel="drivePicker = false"
      @select="onDriveSelect"
      @device="onDriveDevice"
    />
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import UiGlyph from '@/components/UiGlyph.vue';
import ContentMediaGrid from '@/components/content/ContentMediaGrid.vue';
import ContentMediaPickerModal from '@/components/content/ContentMediaPickerModal.vue';
import MediaAgentMemoryPane from '@/components/content/MediaAgentMemoryPane.vue';
import MediaAgentSchedules from '@/components/content/MediaAgentSchedules.vue';
import MediaAgentComposer from '@/components/content/MediaAgentComposer.vue';
import MediaAgentBatchPanel from '@/components/content/MediaAgentBatchPanel.vue';
import { formatMoney, formatTokens, turnCost } from '@/utils/leadCost';
import { useAuthContext } from '@/composables/useAuth';
import { usePermissions } from '@/composables/usePermissions';
import { useRouter } from 'vue-router';
import contactsService from '@/services/contactsService';
import websocketServiceModule from '@/services/websocketService';
import {
  cancelMediaAgentJob,
  createMediaAgentSession,
  startFreshMediaAgentSession,
  resumeMediaAgentSession,
  searchMediaAgentSessions,
  deleteMediaAgentSession,
  fetchListingBatch,
  fetchListingBatches,
  fetchMediaAgentJobs,
  fetchMediaAgentSessions,
  fetchMediaAgentSkills,
  postMediaAgentTurn,
  saveMediaAgentSession,
  decideLeadStep,
  answerLeadQuestion,
  steerLeadJob,
  fetchLeadTrace,
  fetchLeadUndoPlan,
  undoLeadTurn,
  fetchLeadView,
  continueLeadJob,
  fetchLeadModels,
  fetchModelPrices,
  saveSessionSettings,
  fetchSchedules,
  markScheduleSeen,
} from '@/services/mediaAgentService';

const { websocketService } = websocketServiceModule;
const LEAD_REST = new Set(['done', 'failed', 'partial', 'cancelled', 'waiting_human']);
const LEAD_POLL_MS = 4000;

const props = defineProps({
  /** Contact user id — history scoped by contact in DB; empty = studio */
  storageNamespace: { type: String, default: '' },
  showAiToggle: { type: Boolean, default: false },
  aiActive: { type: Boolean, default: false },
  /** Скрыть свой композер — ввод идёт из ChatInterface контакта */
  hideComposer: { type: Boolean, default: false },
});
defineEmits(['toggle-ai']);

const LEGACY_STORAGE_BASE = 'media-agent-sessions-v2';

const contactId = computed(() => {
  const raw = String(props.storageNamespace || '').trim();
  if (!raw || raw.startsWith('guest_')) return '';
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? String(n) : '';
});

const { t, locale } = useI18n();
const { userId: sessionUserId } = useAuthContext();
const { canManageSettings } = usePermissions();
const router = useRouter();

const pane = ref('home');
const jobs = ref([]);
const jobsError = ref('');
const openJobId = ref('');
const recentOpen = ref(false);
const sectionsOpen = ref(false);
const SECTIONS = [
  { id: 'memory', label: 'content.media.agent.memoryNav' },
  { id: 'schedules', label: 'content.media.agent.schedNav' },
];
const currentSection = computed(() => SECTIONS.find((item) => item.id === pane.value) || null);
const plusOpen = ref(false);
const skillOpen = ref(false);
const drivePicker = ref(false);
const fileRef = ref(null);
const csvRef = ref(null);
const threadRef = ref(null);
const draft = ref('');
const sending = ref(false);
const pendingFiles = ref([]);
const pendingDrive = ref([]);
const pendingCsv = ref(null);
const pendingMentions = ref([]);

function addMention(item) {
  if (pendingMentions.value.length >= 10) return;
  if (pendingMentions.value.some((m) => m.kind === item.kind && m.id === item.id)) return;
  pendingMentions.value.push(item);
}
const ownerOpen = ref(false);
const ownerQuery = ref('');
const ownerHits = ref([]);
const targetOwnerUserId = ref(null);
let ownerSearchTimer = null;
const sessions = ref([]);
const activeId = ref('');
const preview = ref(null);
const installedSkills = ref([]);
let persistTimer = null;
let persistSeq = 0;
/** Очередь turn'ов, пока идёт генерация / другой turn */
const turnQueue = [];
let activeJobId = null;
let activeAssistantId = null;
let interruptRequested = false;
let drainingQueue = false;

const SERVER_SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isServerSessionId(id) {
  return SERVER_SESSION_RE.test(String(id || ''));
}

function mapServerSession(row) {
  return {
    id: row.id,
    title: row.title || t('content.media.agent.defaultTitle'),
    skillId: row.skillId || '',
    planMode: Boolean(row.planMode),
    leadModel: row.leadModel || '',
    messages: sanitizeSessionMessages(row.messages || []),
    archived: Boolean(row.archived),
    createdAt: row.createdAt || row.updatedAt || Date.now(),
    updatedAt: row.updatedAt || Date.now(),
  };
}

function adoptServerId(localId, serverId) {
  if (!isServerSessionId(serverId) || String(localId) === String(serverId)) return;
  const row = sessions.value.find((item) => item.id === localId);
  if (row) row.id = serverId;
  if (activeId.value === localId) activeId.value = serverId;
}

const current = computed(() => (
  sessions.value.find((s) => s.id === activeId.value) || sessions.value[0] || {
    id: '',
    title: t('content.media.agent.defaultTitle'),
    skillId: '',
    planMode: false,
    leadModel: '',
    messages: [],
    createdAt: 0,
    updatedAt: 0,
  }
));

const hasThread = computed(() => (current.value.messages || []).length > 0);

const activePlan = computed(() => {
  const withPlan = (current.value.messages || []).filter((m) => m.leadPlan?.length);
  return withPlan.length ? withPlan[withPlan.length - 1].leadPlan : [];
});

const planMode = computed(() => Boolean(current.value.planMode));
const leadModels = ref([]);
const modelPrices = ref([]);

/** «Сначала план» и модель — настройки беседы на сервере. */
function updateChatSettings(patch) {
  const row = sessions.value.find((x) => x.id === activeId.value);
  if (!row) return;
  Object.assign(row, patch);
  if (isServerSessionId(row.id)) void saveSessionSettings(row.id, patch).catch(() => {});
}

function togglePlanMode() {
  updateChatSettings({ planMode: !planMode.value });
}

function pickModel(id) {
  updateChatSettings({ leadModel: String(id || '') });
}

async function loadModelsAndPrices() {
  try {
    const [models, prices] = await Promise.all([fetchLeadModels(), fetchModelPrices()]);
    leadModels.value = models;
    modelPrices.value = prices;
  } catch { /* выбор модели — «Авто», цена — только токены */ }
}

function usageLine(usage) {
  if (!usage?.calls) return '';
  const parts = [t('content.media.agent.costTokens', {
    input: formatTokens(usage.input, locale.value),
    output: formatTokens(usage.output, locale.value),
  })];
  const { amounts, unpriced } = turnCost(usage, modelPrices.value);
  const money = Object.entries(amounts).map(([currency, sum]) => formatMoney(sum, currency, locale.value));
  if (money.length) parts.push(money.join(' + '));
  const rows = Object.entries(usage.by_model || {});
  const lead = rows.filter(([, row]) => !row.helper).map(([key]) => key.slice(key.indexOf(':') + 1));
  if (lead.length) parts.push(lead.join(', '));
  if (rows.some(([, row]) => row.helper)) parts.push(t('content.media.agent.costHelpers'));
  if (unpriced.length) parts.push(t('content.media.agent.costNoPrice', { models: unpriced.join(', ') }));
  return parts.join(' · ');
}

function togglePlanItem(m, itemId) {
  const skip = new Set(m.planSkip || []);
  if (skip.has(itemId)) skip.delete(itemId);
  else skip.add(itemId);
  patchAnyMessage(m.id, { planSkip: [...skip] });
}

function planItems(m) {
  return (m.leadPlan || []).filter((item) => item.status !== 'cancelled');
}

function runPlan(m) {
  const skip = new Set(m.planSkip || []);
  const items = planItems(m);
  const keep = items.filter((item) => !skip.has(item.id));
  if (!keep.length) return;
  const dropped = items.filter((item) => skip.has(item.id));
  const lines = [t('content.media.agent.runPlanText'), ...keep.map((item, i) => `${i + 1}) ${item.text}`)];
  if (dropped.length) lines.push(`${t('content.media.agent.runPlanSkip')} ${dropped.map((item) => item.text).join('; ')}`);
  patchAnyMessage(m.id, { planRun: true });
  void send({ forcedText: lines.join('\n'), execute: true });
}

const sessionsWithHistory = computed(() =>
  sessions.value.filter((s) => (s.messages || []).length > 0)
);

const resolvedOwnerId = computed(() => {
  const mine = Number(sessionUserId.value);
  return Number.isInteger(mine) && mine > 0 ? mine : null;
});

const ownerLabel = computed(() => {
  const id = resolvedOwnerId.value;
  if (!id) return '';
  if (Number(id) === Number(sessionUserId.value)) {
    return t('content.media.agent.ownerMe', { id });
  }
  return t('content.media.agent.ownerPicked', { id });
});

function persist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushPersist();
  }, 400);
}

async function flushPersist() {
  const seq = ++persistSeq;
  const slim = sessions.value
    .filter((s) => (s.messages || []).length)
    .map((s) => ({
      ...s,
      messages: (s.messages || []).slice(-40),
    }))
    .slice(0, 24);
  const cid = contactId.value || null;
  for (const s of slim) {
    if (seq !== persistSeq) return;
    try {
      let id = s.id;
      if (!isServerSessionId(id)) {
        const opened = await openLiveSession();
        adoptServerId(id, opened.id);
        id = opened.id;
      }
      const data = await saveMediaAgentSession({ ...s, id }, cid);
      const serverId = data?.session?.id;
      if (isServerSessionId(serverId)) adoptServerId(id, serverId);
    } catch {
      /* keep UI; next persist retries */
    }
  }
}

/** Старая история только в localStorage — больше не поднимаем, только чистим. */
function wipeLegacyLocalHistory() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_STORAGE_BASE)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

async function openLiveSession() {
  const data = await createMediaAgentSession(contactId.value || undefined);
  const row = data?.session;
  if (!row || !isServerSessionId(row.id)) {
    throw new Error('SESSION_ID');
  }
  return mapServerSession(row);
}

async function loadSessions() {
  wipeLegacyLocalHistory();
  try {
    const data = await fetchMediaAgentSessions(contactId.value || undefined);
    const list = (Array.isArray(data?.sessions) ? data.sessions : [])
      .filter((s) => isServerSessionId(s.id));
    if (list.length) {
      sessions.value = list.map(mapServerSession);
      const live = sessions.value.find((s) => !s.archived) || sessions.value[0];
      activeId.value = live.id;
      return;
    }
  } catch { /* открыть через POST */ }
  try {
    const s = await openLiveSession();
    sessions.value = [s];
    activeId.value = s.id;
  } catch {
    sessions.value = [];
    activeId.value = '';
  }
}

async function ensureServerSession() {
  const currentRow = sessions.value.find((x) => x.id === activeId.value && isServerSessionId(x.id));
  if (currentRow) return currentRow;
  const any = sessions.value.find((x) => isServerSessionId(x.id));
  if (any) {
    activeId.value = any.id;
    return any;
  }
  const s = await openLiveSession();
  sessions.value = [s];
  activeId.value = s.id;
  return sessions.value[0];
}

async function newTask() {
  try {
    const data = await startFreshMediaAgentSession(contactId.value || undefined);
    const fresh = mapServerSession(data?.session || {});
    if (!isServerSessionId(fresh.id)) return;
    const kept = sessions.value
      .filter((s) => s.id !== fresh.id && (s.messages || []).length)
      .map((s) => ({ ...s, archived: true }));
    sessions.value = [fresh, ...kept];
    activeId.value = fresh.id;
    pane.value = 'home';
    preview.value = null;
    draft.value = '';
    pendingFiles.value = [];
    pendingDrive.value = [];
  } catch {
    /* кнопка не затирает текущий чат, если сервер не выдал новый id */
  }
}

async function openSession(id) {
  const s = sessions.value.find((x) => x.id === id);
  if (s?.archived) {
    try {
      const data = await resumeMediaAgentSession(id);
      const live = mapServerSession(data?.session || s);
      sessions.value = sessions.value.map((row) => {
        if (row.id === live.id) return { ...row, ...live, archived: false };
        return { ...row, archived: true };
      });
    } catch {
      return;
    }
  }
  const opened = sessions.value.find((x) => x.id === id);
  if (opened) opened.messages = sanitizeSessionMessages(opened.messages || []);
  activeId.value = id;
  pane.value = 'home';
  preview.value = null;
  markChatSeen(id);
  nextTick(() => scrollBottom());
}

const schedules = ref([]);
const schedulesLoaded = ref(false);
const schedulesError = ref('');
const scheduleUnread = computed(() => schedules.value.reduce((sum, item) => sum + (item.unread || 0), 0));

async function loadSchedules() {
  try {
    schedules.value = await fetchSchedules();
    schedulesLoaded.value = true;
    schedulesError.value = '';
  } catch (e) {
    schedulesError.value = e.response?.data?.error || e.message || t('content.media.agent.schedLoadFailed');
  }
}

function openSchedules() {
  pane.value = 'schedules';
  void loadSchedules();
}

/** Открытый чат задачи — её итоги прочитаны. */
function markChatSeen(sessionId) {
  const item = schedules.value.find((row) => row.session_id === sessionId && row.unread);
  if (!item) return;
  item.unread = 0;
  void markScheduleSeen(item.id).catch(() => {});
}

async function openScheduleChat(item) {
  await openFoundChat({ id: item.session_id });
  if (activeId.value !== item.session_id) {
    schedulesError.value = chatSearchError.value || t('content.media.agent.schedFailed');
    pane.value = 'schedules';
  }
}

/** Запуск по расписанию дописал сообщения в чат задачи — добавить новые, ничего своего не затирая. */
function onScheduleEvent(evt) {
  void loadSchedules();
  const row = sessions.value.find((s) => s.id === evt.session_id);
  if (!row || !Array.isArray(evt.messages)) return;
  const known = new Set((row.messages || []).map((m) => m.id));
  const fresh = evt.messages.filter((m) => m?.id && !known.has(m.id));
  if (!fresh.length) return;
  row.messages = [...(row.messages || []), ...sanitizeSessionMessages(fresh)];
  void resumeLeadWatch();
  if (row.id === activeId.value && pane.value === 'home') {
    markChatSeen(row.id);
    scrollBottom();
  }
}

const chatQuery = ref('');
const chatHits = ref([]);
const chatSearching = ref(false);
const chatSearchError = ref('');
let chatSearchTimer = null;
let chatSearchSeq = 0;

function onChatSearch() {
  clearTimeout(chatSearchTimer);
  const q = chatQuery.value.trim();
  const seq = ++chatSearchSeq;
  chatSearchError.value = '';
  if (q.length < 2) {
    chatHits.value = [];
    chatSearching.value = false;
    return;
  }
  chatSearching.value = true;
  chatSearchTimer = setTimeout(async () => {
    try {
      const rows = await searchMediaAgentSessions(q);
      if (seq === chatSearchSeq) chatHits.value = rows;
    } catch (e) {
      if (seq === chatSearchSeq) {
        chatHits.value = [];
        chatSearchError.value = e.response?.data?.error || e.message || t('content.media.agent.chatSearchFailed');
      }
    } finally {
      if (seq === chatSearchSeq) chatSearching.value = false;
    }
  }, 250);
}

function clearChatSearch() {
  chatQuery.value = '';
  onChatSearch();
}

function formatHitDate(ms) {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(locale.value);
}

function formatCreatedAt(ms) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale.value, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Найденный чат может быть старше списка «Недавние» — тогда открываем его с сервера. */
async function openFoundChat(hit) {
  if (!sessions.value.some((s) => s.id === hit.id)) {
    try {
      const data = await resumeMediaAgentSession(hit.id);
      const live = mapServerSession(data?.session || {});
      if (!isServerSessionId(live.id)) return;
      sessions.value = [live, ...sessions.value.map((row) => ({ ...row, archived: true }))];
    } catch (e) {
      chatSearchError.value = e.response?.data?.error || e.message || t('content.media.agent.chatSearchFailed');
      return;
    }
  }
  await openSession(hit.id);
}

async function deleteSession(id) {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistSeq += 1;

  preview.value = null;
  pane.value = 'home';

  try {
    const data = await deleteMediaAgentSession(id);
    const row = data?.session;
    const rest = sessions.value.filter((s) => s.id !== id);
    if (row && isServerSessionId(row.id) && !rest.some((s) => s.id === row.id)) {
      sessions.value = [mapServerSession(row), ...rest];
    } else {
      sessions.value = rest;
    }
    if (activeId.value === id) {
      const live = sessions.value.find((s) => !s.archived) || sessions.value[0];
      activeId.value = live?.id || '';
    }
    return;
  } catch {
    /* при ошибке сети оставляем список и пробуем открыть живую беседу */
  }
  const rest = sessions.value.filter((s) => s.id !== id && isServerSessionId(s.id));
  if (rest.length) {
    sessions.value = rest;
    if (activeId.value === id) activeId.value = rest[0].id;
    return;
  }
  try {
    const s = await openLiveSession();
    sessions.value = [s];
    activeId.value = s.id;
  } catch {
    sessions.value = sessions.value.filter((s) => s.id !== id);
    if (activeId.value === id) activeId.value = sessions.value[0]?.id || '';
  }
}

function splitParas(text) {
  return String(text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
}

function togglePlus() {
  plusOpen.value = !plusOpen.value;
  skillOpen.value = false;
}

function toggleSkillMenu() {
  skillOpen.value = !skillOpen.value;
  plusOpen.value = false;
}

function onShellClick() {
  plusOpen.value = false;
  skillOpen.value = false;
  recentOpen.value = false;
  sectionsOpen.value = false;
}

function toggleRecent() {
  recentOpen.value = !recentOpen.value;
  sectionsOpen.value = false;
  plusOpen.value = false;
  skillOpen.value = false;
}

function toggleSections() {
  sectionsOpen.value = !sectionsOpen.value;
  recentOpen.value = false;
  plusOpen.value = false;
  skillOpen.value = false;
}

function pickRecent(open) {
  recentOpen.value = false;
  void open();
}

function openSection(id) {
  sectionsOpen.value = false;
  if (id === 'schedules') openSchedules();
  else if (id === 'jobs') void openJobs();
  else pane.value = id;
}

function goOrchestratorSettings(tab) {
  sectionsOpen.value = false;
  if (!canManageSettings.value) return;
  const query = tab ? { tab } : {};
  router.push({ name: 'ai-orchestrator-settings', query });
}

function onFiles(ev) {
  const list = Array.from(ev.target.files || []);
  pendingFiles.value = [...pendingFiles.value, ...list].slice(0, 6);
  plusOpen.value = false;
  ev.target.value = '';
}

function onCsv(ev) {
  const file = ev.target.files?.[0];
  if (file) pendingCsv.value = file;
  plusOpen.value = false;
  ev.target.value = '';
}

function pickOwner(id) {
  const n = Number(id);
  targetOwnerUserId.value = Number.isInteger(n) && n > 0 ? n : null;
  ownerOpen.value = false;
  ownerQuery.value = '';
  ownerHits.value = [];
}

function searchOwners() {
  if (ownerSearchTimer) clearTimeout(ownerSearchTimer);
  ownerSearchTimer = setTimeout(async () => {
    const q = String(ownerQuery.value || '').trim();
    if (!q) {
      ownerHits.value = [];
      return;
    }
    try {
      const data = await contactsService.getContacts({ q, limit: 8 });
      ownerHits.value = (data.contacts || []).map((c) => ({
        id: c.id,
        label: `${c.display_name || c.name || c.email || '—'} #${c.id}`,
      }));
    } catch {
      ownerHits.value = [];
    }
  }, 250);
}

function removeFile(i) {
  pendingFiles.value = pendingFiles.value.filter((_, idx) => idx !== i);
}

function removeDrive(i) {
  pendingDrive.value = pendingDrive.value.filter((_, idx) => idx !== i);
}

function onDriveSelect(item) {
  drivePicker.value = false;
  if (!item) return;
  const id = item.id;
  const name = item.file_name || item.filename || 'drive';
  const url = item.url;
  const kind = item.media_type === 'video' ? 'video' : 'image';
  if (kind === 'image' && id) {
    pendingDrive.value = [...pendingDrive.value, { id, name, url }].slice(0, 4);
  } else if (url) {
    draft.value = `${draft.value} ${t('content.media.agent.driveFile', { name })}`.trim();
  }
  pane.value = 'home';
  plusOpen.value = false;
}

function onDriveDevice() {
  drivePicker.value = false;
  fileRef.value?.click();
}

function selectPreview(p) {
  preview.value = p;
}

function expandPreview() {
  if (preview.value?.url) window.open(preview.value.url, '_blank', 'noopener');
}

function skillIntro(skill) {
  if (skill?.id === 'listing-photo' || skill?.name === 'listing-photo') {
    return {
      text: t('content.media.agent.introLead'),
      bullets: [
        t('content.media.agent.intro1'),
        t('content.media.agent.intro2'),
        t('content.media.agent.intro3'),
        t('content.media.agent.intro4'),
      ],
      closing: t('content.media.agent.introClose'),
      askLabel: t('content.media.agent.introAsk'),
    };
  }
  return {
    text: skill?.description || t('content.media.agent.introLead'),
    bullets: [],
  };
}

async function applySkill(skill) {
  let s;
  try {
    s = await ensureServerSession();
  } catch {
    return;
  }
  s.title = skill.title || skill.name || s.title;
  s.skillId = skill.id || skill.name || '';
  const intro = skillIntro(skill);
  s.messages = [{
    id: uid(),
    role: 'assistant',
    text: intro.text,
    bullets: intro.bullets,
    closing: intro.closing || '',
    askLabel: intro.askLabel || '',
  }];
  sessions.value = [s];
  activeId.value = s.id;
  pane.value = 'home';
  plusOpen.value = false;
  skillOpen.value = false;
  persist();
}

function historyForApi() {
  return (current.value.messages || [])
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .filter((m) => m.text)
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.text }));
}

function patchMessage(id, patch) {
  const s = sessions.value.find((x) => x.id === activeId.value);
  if (!s) return;
  s.messages = s.messages.map((m) => (m.id === id ? { ...m, ...patch } : m));
  persist();
}

/** Сообщение в любой беседе: события задачи приходят и когда открыта другая. */
function patchAnyMessage(id, patch, { save = true } = {}) {
  for (const s of sessions.value) {
    const idx = (s.messages || []).findIndex((m) => m.id === id);
    if (idx < 0) continue;
    s.messages.splice(idx, 1, { ...s.messages[idx], ...patch });
    if (save) persist();
    return s.messages[idx];
  }
  return null;
}

function findMessage(predicate) {
  for (const s of sessions.value) {
    const found = (s.messages || []).find(predicate);
    if (found) return found;
  }
  return null;
}

function listingIntentFromText(text) {
  const t0 = String(text || '').toLowerCase();
  return /объявлен|listing|продать|продаю|продаём|продаем|продаж/.test(t0)
    && !/магазин|store|товар\b|токен\s+оплат/.test(t0);
}

function storeAskOption(label) {
  const s = String(label || '').toLowerCase();
  return /магазин|store|токен|и объявление,\s*и магазин|both/.test(s);
}

/** Убрать развилку listing/store, если из текста/тетрадки уже listing. */
function leadAskOptions(message) {
  const opts = Array.isArray(message?.leadQuestion?.options) ? message.leadQuestion.options : [];
  if (!opts.length) return opts;
  const notebookKind = message?.leadNotebook?.fieldDraft?.card_kind
    || current.value?.leadNotebook?.fieldDraft?.card_kind;
  const lastUser = [...(current.value.messages || [])].reverse().find((m) => m.role === 'user');
  const listing = notebookKind === 'listing' || listingIntentFromText(lastUser?.text || '');
  if (!listing) return opts;
  const filtered = opts.filter((opt) => !storeAskOption(opt.label));
  return filtered.length ? filtered : opts;
}

function buildLocalAttachments(files = []) {
  return (Array.isArray(files) ? files : [])
    .filter((f) => f && String(f.type || '').startsWith('image/'))
    .slice(0, 6)
    .map((f) => ({
      url: URL.createObjectURL(f),
      name: f.name || 'image',
      kind: 'image',
      blob: true,
    }));
}

function revokeBlobAttachments(list) {
  for (const att of Array.isArray(list) ? list : []) {
    if (att?.blob && att.url && String(att.url).startsWith('blob:')) {
      try { URL.revokeObjectURL(att.url); } catch { /* ignore */ }
    }
  }
}

function syncUserAttachmentsFromView(view) {
  const list = Array.isArray(view?.attachments) ? view.attachments : [];
  if (!list.length || !view?.job?.id) return;
  const s = current.value;
  const users = (s.messages || []).filter((m) => m.role === 'user');
  const last = users[users.length - 1];
  if (!last) return;
  revokeBlobAttachments(last.attachments);
  patchAnyMessage(last.id, {
    attachments: list.map((row) => ({
      url: row.url,
      name: row.file || row.name || '',
      kind: row.kind || 'image',
      blob: false,
    })),
  }, { save: true });
}

function leadPatch(view) {
  const status = String(view?.job?.status || '');
  return {
    leadJobId: view?.job?.id || null,
    leadStatus: status,
    leadSeq: Number(view?.seq) || 0,
    text: view?.reply || '',
    leadSteps: view?.steps || [],
    leadNotes: view?.notes || [],
    leadPlan: view?.plan || [],
    leadApproval: view?.approval || null,
    leadQuestion: view?.question || null,
    leadNotebook: view?.notebook || null,
    leadCanContinue: Boolean(view?.can_continue),
    leadUndo: view?.undo || null,
    leadMode: view?.mode || 'execute',
    leadUsage: view?.usage || null,
    leadLive: '',
    ...(status === 'cancelled' && !view?.reply ? { text: t('content.media.agent.leadStopped') } : {}),
    sources: view?.sources || [],
    leadRefs: view?.references || [],
    leadAttachments: view?.attachments || [],
    previews: (view?.media || []).map((item) => ({
      kind: item.kind,
      url: item.url,
      name: item.file_name || '',
    })),
    status: status === 'failed' ? 'error' : (LEAD_REST.has(status) ? 'done' : 'generating'),
    error: status === 'failed' ? (view?.error || t('content.media.agent.genFailed')) : '',
  };
}

/** jobId → { assistantId, resolve, timer } — ждём точки покоя задачи. */
const leadWaiters = new Map();

function releaseLeadWaiter(jobId) {
  const waiter = leadWaiters.get(jobId);
  if (!waiter) return;
  clearInterval(waiter.timer);
  leadWaiters.delete(jobId);
  waiter.resolve();
}

function applyLeadView(assistantId, view) {
  const message = findMessage((m) => m.id === assistantId);
  if (!message || !view?.job?.id) return;
  if ((Number(view.seq) || 0) < (Number(message.leadSeq) || 0)) return;
  patchAnyMessage(assistantId, leadPatch(view));
  syncUserAttachmentsFromView(view);
  void attachLeadBatch(assistantId, view.batches);
  if (LEAD_REST.has(view.job.status)) {
    releaseLeadWaiter(view.job.id);
    scrollBottom();
  }
}

const leadBatchLoads = new Set();

async function attachLeadBatch(assistantId, batches) {
  const batchId = Array.isArray(batches) ? batches.at(-1) : null;
  if (!batchId || leadBatchLoads.has(batchId)) return;
  if (findMessage((m) => m.id === assistantId)?.batch?.id === batchId) return;
  leadBatchLoads.add(batchId);
  try {
    const { batch } = await fetchListingBatch(batchId);
    if (batch?.id) patchAnyMessage(assistantId, { batch });
  } catch { /* панель пакета подтянется при следующем состоянии */ } finally {
    leadBatchLoads.delete(batchId);
  }
}

function onLeadEvent(evt) {
  if (evt?.event === 'schedule') {
    onScheduleEvent(evt);
    return;
  }
  const jobId = evt?.job_id;
  if (!jobId) return;
  const assistantId = leadWaiters.get(jobId)?.assistantId
    || findMessage((m) => m.leadJobId === jobId)?.id;
  if (!assistantId) return;
  if (evt.event === 'delta') {
    const message = findMessage((m) => m.id === assistantId);
    if (!message) return;
    patchAnyMessage(assistantId, { leadLive: `${message.leadLive || ''}${evt.text || ''}` }, { save: false });
    if (assistantId === activeAssistantId) scrollBottom();
    return;
  }
  if (evt.event === 'state' && evt.view) applyLeadView(assistantId, evt.view);
}

/** Ждать, пока задача не остановится; без сокета — опрос раз в несколько секунд. */
function awaitLead(jobId, assistantId) {
  releaseLeadWaiter(jobId);
  return new Promise((resolve) => {
    const tick = async () => {
      try {
        applyLeadView(assistantId, await fetchLeadView(jobId));
      } catch { /* следующий опрос */ }
    };
    leadWaiters.set(jobId, { assistantId, resolve, timer: setInterval(tick, LEAD_POLL_MS) });
  });
}

async function runLead(message, request) {
  sending.value = true;
  interruptRequested = false;
  activeAssistantId = message.id;
  patchAnyMessage(message.id, {
    status: 'generating',
    leadApproval: null,
    leadQuestion: null,
    leadCanContinue: false,
    error: '',
  });
  try {
    const data = await request();
    applyLeadView(message.id, data);
    if (!LEAD_REST.has(data?.job?.status) && data?.job?.id) {
      activeJobId = data.job.id;
      await awaitLead(data.job.id, message.id);
    }
  } catch (e) {
    patchAnyMessage(message.id, {
      status: 'error',
      leadApproval: e.response?.status === 409 ? null : message.leadApproval,
      error: e.response?.data?.error || e.message || t('content.media.agent.leadFailed'),
    });
  } finally {
    sending.value = false;
    activeJobId = null;
    activeAssistantId = null;
    persist();
    await scrollBottom();
    if (turnQueue.length) void drainTurnQueue();
  }
}

const askPicks = ref({});

function withoutKey(obj, key) {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => k !== String(key)));
}

function askPicked(message) {
  return askPicks.value[message.id] || [];
}

function answerLead(message, optionIds = [], text = '') {
  if (!message?.leadJobId || sending.value) return;
  askPicks.value = withoutKey(askPicks.value, message.id);
  void runLead(message, () => answerLeadQuestion(message.leadJobId, { optionIds, text }));
}

function pickAnswer(message, option) {
  if (!message.leadQuestion?.allow_multiple) {
    answerLead(message, [option.id]);
    return;
  }
  const picked = askPicked(message);
  askPicks.value = {
    ...askPicks.value,
    [message.id]: picked.includes(option.id) ? picked.filter((id) => id !== option.id) : [...picked, option.id],
  };
}

function pendingQuestionMessage() {
  const s = sessions.value.find((x) => x.id === activeId.value);
  const last = [...(s?.messages || [])].reverse().find((m) => m.role === 'assistant');
  return last?.leadQuestion && last.leadJobId ? last : null;
}

/** Сообщение без файлов во время хода — ведущему в ту же задачу; ответ на открытый вопрос — ответом. */
async function steerActiveLead(text) {
  const asking = !sending.value ? pendingQuestionMessage() : null;
  if (asking) {
    draft.value = '';
    answerLead(asking, [], text);
    return true;
  }
  const target = sending.value && activeJobId && activeAssistantId
    ? findMessage((m) => m.id === activeAssistantId && m.leadJobId === activeJobId)
    : null;
  if (!target) return false;
  try {
    const data = await steerLeadJob(activeJobId, text);
    if (!data?.accepted) return false;
    patchAnyMessage(target.id, { leadSteerLocal: [...(target.leadSteerLocal || []), text] });
    draft.value = '';
    return true;
  } catch {
    return false;
  }
}

const traces = ref({});
const undoPlans = ref({});
const undoError = ref({});
const undoBusy = ref(false);

async function openUndo(message) {
  const jobId = message.leadJobId;
  undoError.value = withoutKey(undoError.value, jobId);
  undoBusy.value = true;
  try {
    const data = await fetchLeadUndoPlan(jobId);
    undoPlans.value = { ...undoPlans.value, [jobId]: data.items || [] };
  } catch (e) {
    undoError.value = { ...undoError.value, [jobId]: e.response?.data?.error || e.message };
  } finally {
    undoBusy.value = false;
  }
}

function cancelUndo(message) {
  undoPlans.value = withoutKey(undoPlans.value, message.leadJobId);
}

async function confirmUndo(message) {
  const jobId = message.leadJobId;
  undoBusy.value = true;
  try {
    const view = await undoLeadTurn(jobId);
    patchMessage(message.id, { leadUndo: view.undo || null, leadNotes: view.notes || message.leadNotes });
    undoPlans.value = withoutKey(undoPlans.value, jobId);
  } catch (e) {
    undoError.value = { ...undoError.value, [jobId]: e.response?.data?.error || e.message };
  } finally {
    undoBusy.value = false;
  }
}

/** Правка своего сообщения: { token, id, text, mentions, jobs: [{ jobId, messageId, waiting, items }], revert, loading, blocked, busy, error }. */
const edit = ref(null);
const editRevertItems = computed(() => (edit.value?.jobs || []).flatMap((job) => job.items));
watch(activeId, cancelEdit);

function laterLeadMessages(messageId) {
  const list = current.value.messages || [];
  const idx = list.findIndex((m) => m.id === messageId);
  return idx < 0 ? [] : list.slice(idx + 1).filter((m) => m.role === 'assistant' && m.leadJobId);
}

async function startEdit(message) {
  if (sending.value) return;
  const token = uid();
  edit.value = {
    token,
    id: message.id,
    text: message.text || '',
    mentions: Array.isArray(message.mentions) ? message.mentions : [],
    jobs: [],
    revert: true,
    loading: true,
    busy: false,
    error: '',
  };
  const later = laterLeadMessages(message.id).filter((m) => !m.leadUndo?.results);
  let patch;
  try {
    const plans = await Promise.all(later.map(async (m) => {
      const data = await fetchLeadUndoPlan(m.leadJobId);
      const waiting = m.leadStatus === 'waiting_human';
      const items = data.can || waiting ? data.items || [] : [];
      return { jobId: m.leadJobId, messageId: m.id, waiting, items };
    }));
    patch = { jobs: plans, loading: false };
  } catch (e) {
    patch = { loading: false, blocked: true, error: e.response?.data?.error || e.message };
  }
  if (edit.value?.token === token) Object.assign(edit.value, patch);
}

function cancelEdit() {
  if (!edit.value?.busy) edit.value = null;
}

/** Остановить ждущие ходы после сообщения, вернуть их изменения (от новых к старым), обрезать чат и отправить заново. */
async function submitEdit() {
  const state = edit.value;
  const text = String(state?.text || '').trim();
  if (!state || state.busy || state.loading || state.blocked || !text || sending.value) return;
  edit.value = { ...state, busy: true, error: '' };
  const jobs = [...state.jobs].reverse().map((job) => ({ ...job }));
  let done = state.done || 0;
  let total = state.total || 0;
  try {
    for (const job of jobs.filter((row) => row.waiting)) {
      await cancelMediaAgentJob(job.jobId);
      job.waiting = false;
    }
    if (state.revert) {
      for (const job of jobs.filter((row) => row.items.length)) {
        const view = await undoLeadTurn(job.jobId);
        const results = view?.undo?.results || [];
        done += results.filter((row) => row.status === 'done').length;
        total += results.length;
        job.items = [];
        patchMessage(job.messageId, { leadUndo: view?.undo || null });
      }
    }
  } catch (e) {
    edit.value = {
      ...state,
      jobs: jobs.reverse(),
      done,
      total,
      busy: false,
      error: e.response?.data?.error || e.message,
    };
    return;
  }
  const s = sessions.value.find((x) => x.id === activeId.value);
  const idx = (s?.messages || []).findIndex((m) => m.id === state.id);
  if (!s || idx < 0) {
    edit.value = null;
    return;
  }
  s.messages = s.messages.slice(0, idx);
  edit.value = null;
  persist();
  await send({
    forcedText: text,
    edited: true,
    mentions: state.mentions,
    revertNote: total ? t('content.media.agent.editReverted', { done, total }) : '',
  });
}

async function toggleTrace(jobId) {
  if (traces.value[jobId]) {
    traces.value = withoutKey(traces.value, jobId);
    return;
  }
  try {
    const data = await fetchLeadTrace(jobId);
    traces.value = { ...traces.value, [jobId]: data.trace };
  } catch (e) {
    jobsError.value = e.response?.data?.error || e.message || t('content.media.agent.jobsFailed');
  }
}

function formatSec(ms) {
  return `${(Math.max(0, Number(ms) || 0) / 1000).toFixed(1)} с`;
}

function traceSummary(trace) {
  const modelMs = (trace.model_log || []).reduce((sum, row) => sum + (Number(row.ms) || 0), 0);
  const toolMs = (trace.steps || []).reduce((sum, row) => sum + (Number(row.ms) || 0), 0);
  return t('content.media.agent.traceSummary', {
    calls: (trace.model_log || []).length,
    model: formatSec(modelMs),
    tools: (trace.steps || []).length,
    toolsTime: formatSec(toolMs),
  });
}

function clipTrace(text) {
  const value = String(text || '');
  return value.length > 3000 ? `${value.slice(0, 3000)}…` : value;
}

function continueLead(message) {
  if (!message?.leadJobId || sending.value) return;
  void runLead(message, () => continueLeadJob(message.leadJobId));
}

function stopLead() {
  void requestInterrupt(t('content.media.agent.leadStopped'));
}

function leadTimeline(message) {
  const notes = message.leadNotes || [];
  const steps = message.leadSteps || [];
  const out = [];
  for (let i = 0; i <= steps.length; i += 1) {
    notes.filter((n) => n.after_step === i).forEach((n, k) => out.push({ key: `n${i}-${k}`, note: n.text, user: Boolean(n.user) }));
    if (i < steps.length) out.push({ key: steps[i].id || `s${i}`, step: steps[i] });
  }
  const delivered = new Set(notes.filter((n) => n.user).map((n) => n.text));
  (message.leadSteerLocal || [])
    .filter((text) => !delivered.has(text))
    .forEach((text, k) => out.push({ key: `p${k}`, note: text, user: true, pending: true }));
  return out;
}

function leadReplyVisible(message) {
  const text = String(message.text || '').trim();
  if (!text || message.leadQuestion) return false;
  const notes = message.leadNotes || [];
  return notes[notes.length - 1]?.text !== text;
}

/** После перезагрузки страницы — догрузить задачи, которые ещё шли. */
async function resumeLeadWatch() {
  for (const s of sessions.value) {
    for (const m of s.messages || []) {
      if (!m.leadJobId || m.status !== 'generating' || leadWaiters.has(m.leadJobId)) continue;
      try {
        const view = await fetchLeadView(m.leadJobId);
        applyLeadView(m.id, view);
        if (!LEAD_REST.has(view?.job?.status)) void awaitLead(m.leadJobId, m.id);
      } catch {
        patchAnyMessage(m.id, { status: 'done' });
      }
    }
  }
}

function onBatchUpdate(messageId, batch) {
  if (findMessage((m) => m.id === messageId)?.leadJobId) {
    patchAnyMessage(messageId, { batch });
    return;
  }
  patchMessage(messageId, {
    batch,
    pool: batch?.pool || null,
    text: batch?.reply_hint || t('content.media.agent.batchRunning'),
    status: batch?.status === 'done' || batch?.status === 'partial' || batch?.status === 'cancelled'
      ? 'done'
      : batch?.status === 'waiting_human'
        ? 'done'
        : 'generating',
  });
}

async function scrollBottom() {
  await nextTick();
  const el = threadRef.value;
  if (el) el.scrollTop = el.scrollHeight;
}

async function requestInterrupt(reason = '') {
  interruptRequested = true;
  const jobId = activeJobId;
  if (jobId) {
    releaseLeadWaiter(jobId);
    activeJobId = null;
    try {
      await cancelMediaAgentJob(jobId);
    } catch { /* job мог уже завершиться */ }
  }
  if (activeAssistantId) {
    patchMessage(activeAssistantId, {
      status: 'done',
      text: reason || t('content.media.agent.turnInterrupted'),
    });
    activeAssistantId = null;
  }
}

async function drainTurnQueue() {
  if (drainingQueue || sending.value) return;
  const next = turnQueue.shift();
  if (!next) return;
  drainingQueue = true;
  try {
    await executeTurn(next);
  } finally {
    drainingQueue = false;
    if (turnQueue.length && !sending.value) {
      void drainTurnQueue();
    }
  }
}

/**
 * @param {{ text: string, files: File[], driveIds: string[], silent?: boolean, userAlreadyPushed?: boolean }} payload
 */
async function executeTurn(payload) {
  const text = String(payload.text || '').trim();
  const files = Array.isArray(payload.files) ? payload.files.filter(Boolean) : [];
  const driveIds = Array.isArray(payload.driveIds) ? payload.driveIds.filter(Boolean) : [];
  const csvText = String(payload.csvText || '');
  const csvName = String(payload.csvName || '');
  const mentions = Array.isArray(payload.mentions) ? payload.mentions : [];
  const planTurn = Boolean(payload.planTurn);
  const leadModel = String(payload.leadModel || '');
  const silent = Boolean(payload.silent);
  const userAlreadyPushed = Boolean(payload.userAlreadyPushed);

  if (sending.value) {
    turnQueue.push({
      text,
      files,
      driveIds,
      mentions,
      planTurn,
      leadModel,
      silent: true,
      userAlreadyPushed: true,
    });
    return;
  }

  sending.value = true;
  interruptRequested = false;
  let s;
  try {
    s = await ensureServerSession();
  } catch {
    sending.value = false;
    return;
  }
  pane.value = 'home';

  if (!userAlreadyPushed && !silent) {
    if (!(s.messages || []).some((m) => m.role === 'user') && text) {
      s.title = text.slice(0, 48);
    }
    const attachments = buildLocalAttachments(files);
    s.messages.push({
      id: uid(),
      role: 'user',
      text: text || t('content.media.agent.examplesOnly'),
      ...(attachments.length ? { attachments } : {}),
      ...(mentions.length ? { mentions } : {}),
    });
  }

  sessions.value = [s, ...sessions.value.filter((x) => x.id !== s.id)];
  activeId.value = s.id;
  persist();
  await scrollBottom();

  const assistantId = uid();
  activeAssistantId = assistantId;
  s.messages.push({
    id: assistantId,
    role: 'assistant',
    text: '',
    status: 'generating',
  });
  persist();
  await scrollBottom();

  try {
    const data = await postMediaAgentTurn({
      message: text,
      history: historyForApi().slice(0, -1),
      files,
      driveIds,
      skillId: s.skillId || '',
      sessionId: s.id,
      targetOwnerUserId: resolvedOwnerId.value,
      csvText,
      csvName,
      mentions,
      planMode: planTurn,
      leadModel,
    });

    if (interruptRequested) {
      if (data?.job?.id) {
        try { await cancelMediaAgentJob(data.job.id); } catch { /* ignore */ }
      }
      patchMessage(assistantId, {
        status: 'done',
        text: t('content.media.agent.turnInterrupted'),
      });
      return;
    }

    if (data.kind === 'lead') {
      applyLeadView(assistantId, data);
      if (!LEAD_REST.has(data.job?.status) && data.job?.id) {
        activeJobId = data.job.id;
        await awaitLead(data.job.id, assistantId);
      }
      return;
    }

    patchMessage(assistantId, { text: data.reply || '', status: 'done' });
  } catch (e) {
    if (!interruptRequested) {
      const msg = e.response?.data?.error || e.message || t('content.media.agent.genFailed');
      patchMessage(assistantId, { text: '', status: 'error', error: msg });
    }
  } finally {
    sending.value = false;
    activeJobId = null;
    activeAssistantId = null;
    persist();
    await scrollBottom();
    if (turnQueue.length) void drainTurnQueue();
  }
}

async function send(opts) {
  const silent = Boolean(opts && opts.silent);
  const text = String((opts && opts.forcedText) ?? draft.value).trim();
  const edited = Boolean(opts?.edited);
  const forcedFiles = edited ? [] : Array.isArray(opts?.forcedFiles) ? opts.forcedFiles.filter(Boolean) : null;
  const files = silent ? [] : (forcedFiles || pendingFiles.value.slice());
  const driveIds = silent || forcedFiles ? [] : pendingDrive.value.map((d) => d.id).filter(Boolean);
  const csvFile = silent || forcedFiles ? null : pendingCsv.value;
  const mentions = edited
    ? (Array.isArray(opts.mentions) ? opts.mentions : [])
    : silent || forcedFiles ? [] : pendingMentions.value.slice();
  const planTurn = !opts?.execute && planMode.value;
  const chatSettings = { planMode: Boolean(current.value.planMode), leadModel: current.value.leadModel || '' };
  if (!text && !files.length && !driveIds.length && !csvFile) return;
  if (!silent && !edited && text && !files.length && !driveIds.length && !csvFile && !mentions.length
    && await steerActiveLead(text)) return;
  let csvText = '';
  let csvName = '';
  if (csvFile) {
    csvText = await csvFile.text();
    csvName = csvFile.name || 'upload.csv';
  }

  let s;
  try {
    s = await ensureServerSession();
  } catch {
    return;
  }
  let userAlreadyPushed = false;
  if (Boolean(s.planMode) !== chatSettings.planMode || (s.leadModel || '') !== chatSettings.leadModel) {
    Object.assign(s, chatSettings);
    void saveSessionSettings(s.id, chatSettings).catch(() => {});
  }

  if (!silent) {
    if (!(s.messages || []).some((m) => m.role === 'user') && text) {
      s.title = text.slice(0, 48);
    }
    const attachments = buildLocalAttachments(files);
    s.messages.push({
      id: uid(),
      role: 'user',
      text: text || t('content.media.agent.examplesOnly'),
      ...(attachments.length ? { attachments } : {}),
      ...(mentions.length ? { mentions } : {}),
      ...(opts?.revertNote ? { revertNote: opts.revertNote } : {}),
    });
    userAlreadyPushed = true;
    if (!forcedFiles) {
      pendingFiles.value = [];
      pendingDrive.value = [];
      pendingCsv.value = null;
      pendingMentions.value = [];
    }
    if (!edited) draft.value = '';
    sessions.value = [s, ...sessions.value.filter((x) => x.id !== s.id)];
    activeId.value = s.id;
    persist();
    await scrollBottom();
  }

  const payload = {
    text,
    files,
    driveIds,
    csvText,
    csvName,
    mentions,
    planTurn,
    leadModel: chatSettings.leadModel,
    silent,
    userAlreadyPushed: userAlreadyPushed || silent,
  };

  if (sending.value) {
    // Оркестратор: остановиться и пересмотреть задачу по новому сообщению
    turnQueue.push(payload);
    await requestInterrupt(t('content.media.agent.turnInterrupted'));
    // Текущий executeTurn выйдет в finally и вызовет drainTurnQueue
    // Если sending уже false (гонка) — дренируем сами
    if (!sending.value) void drainTurnQueue();
    return;
  }

  await executeTurn(payload);
}

function formatSourceDate(raw) {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw || '');
  return d.toLocaleString();
}

function leadToolLabel(toolId) {
  const key = `content.media.agent.leadTool.${String(toolId || '').replace(/\./g, '_')}`;
  const label = t(key);
  return label === key ? String(toolId || '') : label;
}

function jobStatusLabel(status) {
  const key = `content.media.agent.jobStatus.${String(status || '')}`;
  const label = t(key);
  return label === key ? String(status || '') : label;
}

function formatJobTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

function leadAgentLabel(agentId) {
  const key = `content.media.agent.leadAgent.${String(agentId || '')}`;
  const label = t(key);
  return label === key ? String(agentId || '') : label;
}

function formatLeadArgs(args) {
  const shown = { ...(args || {}) };
  if (Array.isArray(shown.rows)) {
    const total = shown.rows.length;
    shown.rows = shown.rows.slice(0, 3);
    if (total > 3) shown.rows_total = total;
  }
  const text = JSON.stringify(shown, null, 2);
  return text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
}

async function decideLead(message, decision) {
  const jobId = message?.leadApproval?.job_id;
  if (!jobId || sending.value) return;
  if (!message.leadJobId) patchMessage(message.id, { leadJobId: jobId });
  await runLead({ ...message, leadJobId: jobId }, () => decideLeadStep(jobId, decision));
}

function sanitizeSessionMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((m) => {
    let next = m;
    // blob: не переживает reload — оставляем только http(s)/api превью
    if (m?.attachments?.length) {
      const attachments = m.attachments.filter((a) => a?.url && !String(a.url).startsWith('blob:'));
      next = attachments.length === (m.attachments || []).length
        ? m
        : { ...m, ...(attachments.length ? { attachments } : { attachments: undefined }) };
      if (!attachments.length) {
        const { attachments: _drop, ...rest } = next;
        next = rest;
      }
    }
    if (!next || !Array.isArray(next.questions) || !next.questions.length) return next;
    const answers = next.answers && typeof next.answers === 'object' ? next.answers : {};
    const complete = next.questions.every((q) => answers[String(q?.id)]);
    // Не держим «Ответ отправлен», если выбраны не все варианты
    if (next.questionsLocked && !complete) {
      return { ...next, answers, questionsLocked: false };
    }
    return next;
  });
}

async function openJobs() {
  pane.value = 'jobs';
  jobsError.value = '';
  try {
    const [orch, listing] = await Promise.all([
      fetchMediaAgentJobs(),
      fetchListingBatches().catch(() => ({ jobs: [] })),
    ]);
    const orchJobs = Array.isArray(orch.jobs) ? orch.jobs : [];
    const listingJobs = Array.isArray(listing.jobs) ? listing.jobs : [];
    const seen = new Set();
    jobs.value = [...listingJobs, ...orchJobs].filter((job) => {
      if (!job?.id || seen.has(job.id)) return false;
      seen.add(job.id);
      return true;
    });
  } catch (e) {
    jobsError.value = e.response?.data?.error || e.message || t('content.media.agent.jobsFailed');
    jobs.value = [];
  }
}

async function loadInstalled() {
  try {
    const data = await fetchMediaAgentSkills();
    installedSkills.value = data.mine || [];
  } catch {
    installedSkills.value = [];
  }
}

watch(activeId, () => scrollBottom());
watch(
  () => props.storageNamespace,
  async () => {
    [...leadWaiters.keys()].forEach(releaseLeadWaiter);
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    await loadSessions();
    void resumeLeadWatch();
    scrollBottom();
  }
);
onMounted(async () => {
  websocketService.on('lead-event', onLeadEvent);
  await loadSessions();
  void resumeLeadWatch();
  loadInstalled();
  void loadModelsAndPrices();
  void loadSchedules();
  scrollBottom();
});

onBeforeUnmount(() => {
  clearTimeout(chatSearchTimer);
  websocketService.off('lead-event', onLeadEvent);
  [...leadWaiters.keys()].forEach(releaseLeadWaiter);
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
    void flushPersist();
  }
});

defineExpose({ send });
</script>

<style scoped>
.work {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  min-height: calc(100vh - 72px);
  background: #fff;
  border-radius: 12px;
  overflow: hidden;
  position: relative;
}

.work--embedded {
  min-height: 0;
  height: 100%;
  border-radius: 0;
}

.work--preview {
  grid-template-columns: minmax(0, 1fr) minmax(280px, 42%);
}

.work__top {
  padding: 8px 24px 4px;
}

.work__top-inner {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
}

.work__tools {
  display: flex;
  align-items: center;
  gap: 4px;
}

.work__menu {
  position: relative;
}

.work__drop {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 240px;
  max-height: 70vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(17, 24, 39, 0.12);
}

.work__drop--recent {
  width: 340px;
  max-width: calc(100vw - 32px);
}

.work__nav,
.work__task {
  border: 0;
  background: transparent;
  color: #374151;
  cursor: pointer;
  text-align: left;
}

.work__nav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 0.95rem;
}

.work__nav--ico {
  position: relative;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border-radius: 12px;
}

.work__ico {
  display: block;
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.work__dot {
  position: absolute;
  top: 4px;
  right: 3px;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: #2563eb;
  color: #fff;
  font-size: 0.65rem;
  font-weight: 700;
  line-height: 16px;
  text-align: center;
}

.work__badge {
  margin-left: auto;
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #2563eb;
  color: #fff;
  font-size: 0.75rem;
  line-height: 20px;
  text-align: center;
}

.work__nav.is-on,
.work__task.is-on {
  background: #eceef2;
  font-weight: 600;
}

.work__nav:hover,
.work__task:hover {
  background: #eceef2;
}

.work__recent-count {
  margin-left: auto;
  margin-right: 4px;
  min-width: 1.1rem;
  padding: 0 5px;
  border-radius: 999px;
  background: #e5e7eb;
  color: #374151;
  font-size: 0.7rem;
  font-weight: 700;
  line-height: 1.35;
  text-align: center;
}

.work__task {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 7px 6px 7px 12px;
  border-radius: 8px;
  font-size: 0.9rem;
  color: #4b5563;
  text-align: left;
  width: 100%;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.work__task-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.work__task-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.work__task-date {
  font-size: 0.72rem;
  color: #9ca3af;
}
.work__task-del {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #9ca3af;
  display: grid;
  place-items: center;
  cursor: pointer;
  opacity: 0.55;
}
.work__task:hover .work__task-del,
.work__task.is-on .work__task-del {
  opacity: 1;
}
.work__task-del:hover {
  color: #b00020;
  background: rgba(176, 0, 32, 0.08);
}

.chat-search {
  margin-bottom: 6px;
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  font: inherit;
  font-size: 0.85rem;
}

.chat-search__hint {
  margin: 8px 10px;
  font-size: 0.8rem;
  color: #6b7280;
}

.chat-search__hint--error {
  color: #b00020;
}

.chat-hit {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  margin-top: 4px;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.chat-hit:hover,
.chat-hit.is-on {
  background: #eceef2;
}

.chat-hit__title {
  font-size: 0.9rem;
  color: #374151;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-hit__date {
  font-size: 0.72rem;
  color: #9ca3af;
}

.chat-hit__snip {
  font-size: 0.78rem;
  color: #6b7280;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.work__ai {
  position: absolute;
  right: 0;
  min-width: 32px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid #cbd5e1;
  border-radius: 999px;
  background: #fff;
  color: #64748b;
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  cursor: pointer;
}
.work__ai.is-on {
  background: #1a5f9e;
  border-color: #1a5f9e;
  color: #fff;
}

.work__main {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  background: #fff;
  overflow: hidden;
}

.work__pane {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.work__pane > * {
  width: 100%;
  max-width: 760px;
  margin-left: auto;
  margin-right: auto;
  box-sizing: border-box;
}

.home {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 24px 64px;
  min-height: 0;
}

.thread-wrap {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 0;
  overflow: hidden;
  width: 100%;
  max-width: 760px;
  margin-left: auto;
  margin-right: auto;
  box-sizing: border-box;
}

.pro-pill,
.pro-mini {
  font-size: 0.7rem;
  font-weight: 700;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 1px 6px;
  color: #6b7280;
}

.thread {
  flex: 1 1 auto;
  align-self: stretch;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 12px 24px 16px;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  touch-action: pan-y;
  scrollbar-width: none;
  -ms-overflow-style: none;
  box-sizing: border-box;
}

.thread::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.msg {
  margin: 14px 0;
}

.msg--user {
  display: flex;
  justify-content: flex-end;
}

.msg__pill {
  background: #f3f4f6;
  border-radius: 18px;
  padding: 10px 16px;
  max-width: 70%;
  color: #111827;
  line-height: 1.45;
}

.msg__atts {
  margin-top: 8px;
}

.msg__atts-title {
  display: block;
  font-size: 0.72rem;
  color: #6b7280;
  margin-bottom: 4px;
}

.msg__atts-thumbs {
  justify-content: flex-end;
}

.msg__mentions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.msg__mention {
  background: #eef2ff;
  color: #3730a3;
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 0.75rem;
}

.msg__revert-note {
  display: block;
  margin-top: 6px;
  font-size: 0.75rem;
  color: #6b7280;
}

.msg__edit {
  order: -1;
  align-self: center;
  margin-right: 6px;
  border: none;
  background: transparent;
  color: #9ca3af;
  font-size: 0.95rem;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}

.msg--user:hover .msg__edit,
.msg__edit:focus-visible {
  opacity: 1;
}

.msg__edit:hover {
  color: #4b5563;
}

.msg-edit {
  width: min(560px, 85%);
  border: 1px solid #e0e7ff;
  background: #f8faff;
  border-radius: 14px;
  padding: 10px 12px;
}

.msg-edit__text {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #d1d5db;
  border-radius: 10px;
  padding: 8px 10px;
  font: inherit;
  line-height: 1.45;
  resize: vertical;
}

.msg-edit__revert {
  margin-top: 8px;
}

.msg-edit__check {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 0.85rem;
  cursor: pointer;
}

.msg-edit__off {
  opacity: 0.45;
}

.msg-edit__hint {
  margin: 6px 0;
  font-size: 0.75rem;
  color: #6b7280;
}

.msg__body {
  color: #1f2937;
  line-height: 1.55;
}

.msg__body p {
  margin: 0 0 8px;
  white-space: pre-wrap;
}

.msg__body ul {
  margin: 4px 0 8px;
  padding-left: 1.2em;
}

.thumbs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}

.thumb {
  width: 72px;
  height: 72px;
  border: 0;
  padding: 0;
  border-radius: 8px;
  overflow: hidden;
  background: #111;
  cursor: pointer;
  color: #fff;
}

.thumb img,
.thumb span {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: flex;
  align-items: center;
  justify-content: center;
}

.lead-refs {
  margin-top: 8px;
}

.lead-refs__title {
  color: #6b7280;
  font-size: 0.82rem;
}

.lead-refs__item {
  position: relative;
}

.lead-refs__num {
  position: absolute;
  left: 4px;
  top: 4px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: rgba(17, 24, 39, 0.75);
  color: #fff;
  font-size: 0.7rem;
  font-style: normal;
  line-height: 18px;
  text-align: center;
}

.status {
  color: #6b7280;
  font-size: 0.9rem;
}

.status--err {
  color: #b42318;
}

.drive,
.jobs {
  padding: 32px 36px;
}

.drive h2,
.jobs h2 {
  margin: 0 0 8px;
}

.drive p,
.jobs p {
  color: #6b7280;
}

.jobs__error {
  color: #b42318;
}

.jobs__row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  width: 100%;
  margin: 8px 0 0;
  padding: 10px 12px;
  border: 1px solid #e9ecef;
  border-radius: 8px;
  background: #fff;
  font: inherit;
  text-align: left;
  cursor: default;
}

.jobs__row span {
  color: #6b7280;
  font-size: 0.85rem;
}

.jobs__status {
  font-style: normal;
}

.jobs__status--failed,
.jobs__status--error {
  color: #b42318;
}

.jobs__status--waiting_human {
  color: #b54708;
}

.jobs__status--done {
  color: #067647;
}

.jobs__detail {
  padding: 8px 12px 4px;
}

.jobs__waiting {
  color: #b54708 !important;
}

.preview {
  grid-row: 1 / -1;
  background: #0b0c0f;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.preview header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  color: #e5e7eb;
  font-size: 0.82rem;
  background: #111827;
}

.preview header span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview header a,
.preview header button {
  color: #d1d5db;
  background: none;
  border: 0;
  cursor: pointer;
  padding: 4px;
}

.preview video,
.preview img {
  width: 100%;
  flex: 1;
  object-fit: contain;
  background: #000;
  max-height: calc(100vh - 140px);
}

.work__hidden {
  display: none;
}

.sources {
  margin: 10px 0;
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  background: #fafafa;
}

.sources__hint {
  margin: 6px 0;
  color: #6b7280;
  font-size: 0.82rem;
}

.sources ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.sources li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 8px;
  align-items: baseline;
  font-size: 0.82rem;
}

.sources__sys {
  color: #6b7280;
  text-transform: lowercase;
}

.sources a {
  color: #111;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sources time {
  color: #9ca3af;
  font-size: 0.75rem;
  white-space: nowrap;
}

.lead-steps {
  margin: 10px 0;
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  background: #fafafa;
  font-size: 0.82rem;
}

.lead-steps ol {
  margin: 6px 0 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
}

.lead-steps__item {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.lead-steps__tool {
  font-weight: 600;
}

.lead-steps__item--sub {
  margin-left: 14px;
}

.lead-steps__agent {
  color: #4f46e5;
  font-weight: 600;
}

.lead-steps__sum {
  color: #6b7280;
}

.lead-steps__item--failed .lead-steps__sum {
  color: #b91c1c;
}

.lead-steps__item--cancelled .lead-steps__sum {
  text-decoration: line-through;
}

.lead-flow__list {
  margin: 4px 0 8px;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 6px;
  font-size: 0.82rem;
}

.lead-flow__list .lead-steps__item {
  padding: 4px 10px;
  border-left: 2px solid #e5e7eb;
  background: #fafafa;
  border-radius: 0 8px 8px 0;
}

.lead-flow__note {
  font-size: 0.9rem;
  color: #111827;
  white-space: pre-wrap;
}

.lead-flow__note--user {
  color: #374151;
}

.lead-flow__note.is-pending {
  opacity: 0.6;
}

.lead-flow__you {
  font-weight: 600;
}

.lead-flow__live {
  white-space: pre-wrap;
}

.lead-flow__live::after {
  content: '▍';
  margin-left: 2px;
  color: #9ca3af;
  animation: lead-caret 1s steps(2) infinite;
}

@keyframes lead-caret {
  50% { opacity: 0; }
}

.lead-flow__working {
  color: #6b7280;
  font-size: 0.85rem;
}

.lead-flow__btns {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.lead-flow__stop,
.lead-flow__continue {
  padding: 5px 14px;
  border-radius: 8px;
  border: 1px solid #111827;
  background: #fff;
  cursor: pointer;
  font-size: 0.82rem;
}

.lead-flow__continue {
  background: #111827;
  color: #fff;
}

.lead-cost {
  margin: 8px 0 0;
  font-size: 0.75rem;
  color: #9ca3af;
}

.lead-plan-run {
  margin-top: 10px;
  border: 1px solid #e0e7ff;
  background: #f8faff;
  border-radius: 12px;
  padding: 10px 12px;
}

.lead-plan-run ul {
  list-style: none;
  margin: 0 0 10px;
  padding: 0;
}

.lead-plan-run li label {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  padding: 4px 0;
  cursor: pointer;
}

.lead-plan-run__skip {
  color: #9ca3af;
  text-decoration: line-through;
}

.lead-plan-run__hint {
  margin: 0 0 6px;
  font-size: 0.8rem;
  color: #6b7280;
}

.lead-plan {
  align-self: center;
  width: calc(100% - 48px);
  max-width: 520px;
  margin: 8px auto;
  padding: 10px 14px;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  background: #fafafa;
  font-size: 0.85rem;
  box-sizing: border-box;
}

.lead-plan ul {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 3px;
}

.lead-plan__item::before {
  content: '○';
  display: inline-block;
  width: 18px;
  color: #9ca3af;
}

.lead-plan__item--in_progress {
  font-weight: 600;
}

.lead-plan__item--in_progress::before {
  content: '◐';
  color: #4f46e5;
}

.lead-plan__item--done {
  color: #6b7280;
}

.lead-plan__item--done::before {
  content: '●';
  color: #16a34a;
}

.lead-plan__item--cancelled {
  color: #9ca3af;
  text-decoration: line-through;
}

.lead-approve {
  margin: 10px 0;
  padding: 10px 12px;
  border: 1px solid #111827;
  border-radius: 10px;
  background: #fff;
}

.lead-approve__title {
  margin: 0 0 6px;
  font-weight: 600;
}

.lead-approve__args {
  margin: 0 0 8px;
  max-height: 220px;
  overflow: auto;
  padding: 8px;
  border-radius: 8px;
  background: #f3f4f6;
  font-size: 0.75rem;
  white-space: pre-wrap;
  word-break: break-word;
}

.lead-approve__btns {
  display: flex;
  gap: 8px;
}

.lead-undo {
  margin: 10px 0;
  font-size: 0.8125rem;
}

.lead-undo__open {
  padding: 4px 12px;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  background: #fff;
  color: #374151;
  cursor: pointer;
}

.lead-undo__open:disabled {
  opacity: 0.6;
  cursor: default;
}

.lead-undo__title {
  margin: 0 0 6px;
  font-weight: 600;
}

.lead-undo__list {
  margin: 0 0 8px;
  padding: 0;
  list-style: none;
}

.lead-undo__list li {
  margin: 0 0 4px;
}

.lead-undo__mark {
  display: inline-block;
  min-width: 92px;
  margin-right: 6px;
  padding: 1px 6px;
  border-radius: 6px;
  background: #f3f4f6;
  color: #374151;
  font-size: 0.75rem;
}

.lead-undo__item--revert .lead-undo__mark,
.lead-undo__item--delete .lead-undo__mark,
.lead-undo__item--done .lead-undo__mark {
  background: #dcfce7;
  color: #14532d;
}

.lead-undo__item--irreversible .lead-undo__mark,
.lead-undo__item--failed .lead-undo__mark {
  background: #fee2e2;
  color: #7f1d1d;
}

.lead-undo__item--skipped .lead-undo__mark {
  background: #fef3c7;
  color: #92400e;
}

.lead-undo__error {
  margin: 6px 0 0;
  color: #b91c1c;
}

.lead-diff {
  margin: 0 0 8px;
  max-height: 320px;
  overflow: auto;
  font-size: 0.8125rem;
}

.lead-diff__target {
  margin: 0 0 6px;
  color: #374151;
}

.lead-diff__warn,
.lead-diff__note {
  margin: 0 0 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: #fef3c7;
  color: #92400e;
}

.lead-diff__row {
  display: grid;
  gap: 2px;
  margin: 0 0 8px;
}

.lead-diff__field {
  color: #6b7280;
  font-size: 0.75rem;
}

.lead-diff__before,
.lead-diff__after,
.lead-diff__gone {
  padding: 4px 8px;
  border-radius: 6px;
  white-space: pre-wrap;
  word-break: break-word;
}

.lead-diff__before {
  background: #fee2e2;
  color: #7f1d1d;
  text-decoration: line-through;
  text-decoration-color: rgba(127, 29, 29, 0.4);
}

.lead-diff__after {
  background: #dcfce7;
  color: #14532d;
}

.lead-diff__gone {
  background: #f3f4f6;
  color: #6b7280;
  font-style: italic;
}

.lead-approve__yes,
.lead-approve__all,
.lead-approve__no {
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid #111827;
  cursor: pointer;
}

.lead-approve__yes {
  background: #111827;
  color: #fff;
}

.lead-approve__no,
.lead-approve__all {
  background: #fff;
  color: #111827;
}

.lead-approve__yes:disabled,
.lead-approve__all:disabled,
.lead-approve__no:disabled {
  opacity: 0.6;
  cursor: default;
}

.lead-ask {
  margin: 10px 0;
  padding: 10px 12px;
  border: 1px solid #c7d2fe;
  border-radius: 10px;
  background: #f5f7ff;
}

.lead-ask__title {
  margin: 0 0 8px;
  font-weight: 600;
}

.lead-ask__opts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.lead-ask__opt,
.lead-ask__send {
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid #111827;
  background: #fff;
  color: #111827;
  font: inherit;
  cursor: pointer;
}

.lead-ask__opt.is-on,
.lead-ask__send {
  background: #111827;
  color: #fff;
}

.lead-ask__send {
  margin-top: 8px;
}

.lead-ask__opt:disabled,
.lead-ask__send:disabled {
  opacity: 0.6;
  cursor: default;
}

.lead-ask__hint {
  margin: 8px 0 0;
  color: #6b7280;
  font-size: 0.82rem;
}

.jobs__trace-btn {
  margin: 4px 0 8px;
  padding: 4px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 999px;
  background: #fff;
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}

.trace__sum {
  margin: 0 0 6px;
  font-weight: 600;
}

.trace__steps {
  margin: 0 0 8px;
  padding-left: 1.2em;
  font-size: 0.88rem;
}

.trace__steps li {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.trace__steps em {
  margin-left: auto;
  color: #6b7280;
  font-style: normal;
}

.trace__step--failed span:first-child {
  color: #b42318;
}

.trace__muted {
  color: #6b7280;
}

.trace__msgs summary {
  cursor: pointer;
  color: #374151;
}

.trace__msg {
  margin-top: 6px;
  padding: 6px 8px;
  border-left: 3px solid #e5e7eb;
  font-size: 0.82rem;
}

.trace__msg--user {
  border-left-color: #111827;
}

.trace__msg--assistant {
  border-left-color: #6366f1;
}

.trace__msg--tool {
  border-left-color: #10b981;
}

.trace__msg pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 0.78rem;
}

.owner-pick {
  position: fixed;
  inset: 0;
  background: rgba(17, 24, 39, 0.35);
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.owner-pick__card {
  width: min(420px, 100%);
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.owner-pick__card input {
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 8px 10px;
  font: inherit;
}

.owner-pick__row {
  border: 0;
  background: #f3f4f6;
  border-radius: 8px;
  padding: 8px 10px;
  text-align: left;
  cursor: pointer;
  font: inherit;
}

.owner-pick__row:hover {
  background: #e5e7eb;
}

@media (max-width: 900px) {
  .work,
  .work--preview {
    grid-template-columns: minmax(0, 1fr);
  }
  .preview {
    grid-row: auto;
  }
}
</style>
