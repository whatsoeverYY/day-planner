<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Bookmark, BookmarkX, BookOpen, BriefcaseBusiness, CalendarDays, Check, CircleCheck, Footprints } from '@lucide/vue'
import DayPanelPages from './DayPanelPages.vue'
import { ACTIVITY_TONES, type ActivityTone, type HabitDefinition } from '../domain/catalog'
import { WORK_BLOCKS, clock, dayLabel, durationLabel, isWorkday, type Activity, type Habit, type PlannerEvent } from '../domain/planner'

const props = defineProps<{
  day: {
    date: string
    marker?: ActivityTone
    weekLabel: string
    events: PlannerEvent[]
    habits: HabitDefinition[]
    checks?: Set<Habit>
    checkCount: number
  }
  today: string
  dayView: boolean
  mealSummary: string
  showYear: boolean
  calendarReady: boolean
  dayColorPending: boolean
  pendingHabits: Habit[]
  eventTitle: (event: PlannerEvent) => string
  eventDetails: (event: PlannerEvent) => string
  showsDuration: (id: Activity) => boolean
  activityToneClass: (id: Activity) => string
}>()

const showMeals = defineModel<boolean>('showMeals', { required: true })

const emit = defineEmits<{
  edit: [event: PlannerEvent]
  check: [habit: Habit, checked: boolean]
  mark: [tone: ActivityTone | null]
}>()

const dayPanel = ref<HTMLElement | null>(null)
const dayHeading = ref<HTMLHeadingElement | null>(null)
const markerButton = ref<HTMLButtonElement | null>(null)
const markerOpen = ref(false)
const activityMinutes = computed(() => props.day.events.reduce((sum, event) => sum + event.end - event.start, 0))

watch(() => props.day.date, () => { markerOpen.value = false })

function closeMarkerPicker() {
  markerOpen.value = false
  markerButton.value?.focus()
}

function chooseMarker(tone: ActivityTone | null) {
  emit('mark', tone)
  closeMarkerPicker()
}

function focusHeading() {
  dayHeading.value?.focus()
}

function scrollIntoView() {
  dayPanel.value?.scrollIntoView({ block: 'nearest' })
}

defineExpose({ focusHeading, scrollIntoView })

function toggleHabit(habit: Habit, event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const checked = input.checked
  input.checked = props.day.checks?.has(habit) ?? false
  emit('check', habit, checked)
}
</script>

<template>
  <aside ref="dayPanel" class="day-panel" :class="{ 'day-layout': dayView }" aria-labelledby="selected-day-title">
    <header class="day-heading">
      <div class="day-heading-row">
        <div class="day-title">
          <span class="day-caption">
            {{ !dayView && day.date === today ? '今天 · ' : '' }}{{ day.weekLabel }}{{ dayView && day.date === today ? ' · 今天' : '' }}
          </span>
          <h2 id="selected-day-title" ref="dayHeading" tabindex="-1">
            {{ showYear ? day.date.slice(0, 4) + ' 年 ' : '' }}{{ dayLabel(day.date) }}
          </h2>
        </div>
        <button ref="markerButton" type="button" class="planner-button marker-toggle"
          :disabled="!calendarReady" :aria-busy="dayColorPending"
          :aria-expanded="markerOpen" aria-controls="day-marker-options"
          :aria-label="day.marker ? '更改日期标记，当前为' + ACTIVITY_TONES[day.marker] + '书签' : '添加日期标记'"
          @click="markerOpen = !markerOpen" @keydown.esc="markerOpen = false">
          <Bookmark :size="14" :class="day.marker && 'marked tone-' + day.marker" aria-hidden="true" />
          {{ dayColorPending ? '保存中…' : day.marker ? ACTIVITY_TONES[day.marker] : '标记' }}
        </button>
      </div>
      <div v-show="markerOpen" id="day-marker-options" class="marker-options" role="group"
        aria-label="选择日期书签" @keydown.esc.stop="closeMarkerPicker">
        <button v-for="(label, tone) in ACTIVITY_TONES" :key="tone" type="button"
          class="marker-option" :class="'tone-' + tone" :aria-pressed="day.marker === tone"
          :disabled="!calendarReady || dayColorPending" @click="chooseMarker(tone)">
          <Bookmark class="marked" :size="15" aria-hidden="true" />{{ label }}
        </button>
        <button type="button" class="marker-option" :aria-pressed="!day.marker"
          :disabled="!calendarReady || dayColorPending" @click="chooseMarker(null)">
          <BookmarkX :size="15" aria-hidden="true" />无标记
        </button>
      </div>
    </header>

    <DayPanelPages v-model="showMeals" :day-view="dayView" :summary="mealSummary">
      <template #meals><slot :compact="false" /></template>
      <section class="day-section day-agenda" aria-labelledby="day-agenda-title">
        <div class="section-heading">
          <h3 id="day-agenda-title">
            <CalendarDays v-if="dayView" :size="16" aria-hidden="true" />{{ dayView ? '当天活动' : '当天日程' }}
          </h3>
          <span class="agenda-count">
            {{ calendarReady ? day.events.length + ' 项' : '—' }}
            <template v-if="dayView && calendarReady && activityMinutes"> · {{ durationLabel(activityMinutes) }}</template>
          </span>
        </div>
        <div class="agenda">
          <button
            v-for="event in day.events"
            :key="event.id"
            type="button"
            class="agenda-item"
            :class="activityToneClass(event.activity)"
            :title="eventDetails(event)"
            @click="emit('edit', event)"
          >
            <span v-if="dayView" class="agenda-hours">
              <time>{{ clock(event.start) }}</time>
              <span class="dp-sr-only">至</span>
              <time>{{ clock(event.end) }}</time>
            </span>
            <span class="agenda-title-row">
              <span class="agenda-name">{{ eventTitle(event) }}</span>
              <span v-if="event.workException" class="agenda-exception">工作时段例外</span>
              <span v-if="dayView && showsDuration(event.activity)" class="agenda-duration">{{ durationLabel(event.end - event.start) }}</span>
            </span>
            <span v-if="!dayView" class="agenda-meta">
              <span class="agenda-time">{{ clock(event.start) }}–{{ clock(event.end) }}</span>
              <span v-if="showsDuration(event.activity)" class="agenda-duration">{{ durationLabel(event.end - event.start) }}</span>
            </span>
          </button>
          <p v-if="!day.events.length" class="empty-agenda">{{ calendarReady ? '这一天还没有活动' : '当天日程尚未载入' }}</p>
        </div>
        <div v-if="dayView && isWorkday(day.date)" class="agenda-work">
          <BriefcaseBusiness :size="15" aria-hidden="true" />工作时段
          <span v-for="[start, end] in WORK_BLOCKS" :key="start">{{ clock(start) }}–{{ clock(end) }}</span>
        </div>
      </section>

      <section class="day-section habit-section" aria-labelledby="day-habits-title">
        <div class="section-heading">
          <h3 id="day-habits-title"><CircleCheck v-if="dayView" :size="16" aria-hidden="true" />当日打卡</h3>
          <span v-if="day.habits.length" class="habit-count" aria-live="polite">
            {{ day.date > today || !calendarReady ? '—' : `${day.checkCount} / ${day.habits.length}` }}
          </span>
        </div>
        <div v-if="!dayView && day.habits.length && calendarReady" class="habit-progress" aria-hidden="true">
          <span v-for="index in day.habits.length" :key="index" :class="{ done: index <= day.checkCount }"></span>
        </div>
        <label v-for="habit in day.habits" :key="habit.id" class="habit-row">
          <span>
            <Footprints v-if="habit.id === 'steps'" :size="15" aria-hidden="true" />
            <BookOpen v-else-if="habit.id === 'reading'" :size="15" aria-hidden="true" />
            <CircleCheck v-else :size="15" aria-hidden="true" />
            {{ habit.name }}
            <small v-if="habit.archivedAt">已停用</small>
          </span>
          <input
            type="checkbox"
            :checked="calendarReady && (day.checks?.has(habit.id) ?? false)"
            :indeterminate="day.date <= today && !calendarReady"
            :disabled="Boolean(habit.archivedAt) || day.date > today || !calendarReady || pendingHabits.includes(habit.id)"
            :aria-busy="pendingHabits.includes(habit.id)"
            @change="toggleHabit(habit.id, $event)"
          >
          <Check v-if="dayView" class="habit-check" :size="15" aria-hidden="true" />
        </label>
        <p v-if="!day.habits.length" class="empty-agenda">这一天还没有打卡项目</p>
        <p v-else-if="day.date > today" class="future-hint">到当天后可以打卡</p>
        <p v-else-if="!calendarReady" class="future-hint">打卡状态暂不可用</p>
      </section>

      <slot v-if="dayView" :compact="true" />

      <section v-if="!dayView && isWorkday(day.date)" class="phone-work" aria-labelledby="day-work-title">
        <div class="section-heading"><h3 id="day-work-title">工作时段</h3><span>默认避开</span></div>
        <div class="work-pills">
          <span v-for="[start, end] in WORK_BLOCKS" :key="start">{{ clock(start) }}–{{ clock(end) }}</span>
        </div>
      </section>
    </DayPanelPages>
  </aside>
</template>

<style scoped>
.day-heading-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

#app .marker-toggle {
  font-size: 12px;
  color: var(--dp-sub);
}

.marked {
  fill: currentColor;
  color: var(--activity-ink);
}

.marker-options {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  max-width: 260px;
  margin-top: 8px;
  margin-inline-start: auto;
}

#app .marker-option {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 2px;
  min-height: 44px;
  padding: 2px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  font-size: 11px;
  color: var(--dp-sub);
}

#app .marker-option:hover { background: var(--dp-bg); }
#app .marker-option[aria-pressed=true] {
  background: var(--dp-select);
  border-color: var(--dp-accent);
}

.agenda-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.habit-row > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

#app .day-panel.day-layout {
  container: day-panel / inline-size;
  border: 0;
  background: transparent;
  padding: 0;
}

.day-layout .day-title {
  display: flex;
  flex-direction: row-reverse;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 12px;
}

#app .day-layout .day-caption { font-size: 13px; }
#app .day-layout :deep(.day-section) {
  min-width: 0;
  margin: 0;
  padding: 16px;
  border: 1px solid var(--dp-line);
  border-radius: 12px;
  background: var(--dp-paper);
}

#app .day-layout :deep(.section-heading) { min-height: 24px; margin-bottom: 13px; flex-wrap: wrap; }
#app .day-layout :deep(.section-heading h3) { display: flex; align-items: center; gap: 7px; font-size: 15px; }
#app .day-layout :deep(.section-heading h3 svg) { color: var(--dp-accent); }
#app .day-layout :deep(.section-heading span) { font-size: 12px; }

.day-layout .day-agenda { display: flex; flex-direction: column; grid-row: 1 / 3; }
#app .day-layout .agenda { --rail-gap: 14px; gap: var(--rail-gap); flex: 1; align-content: start; }
#app .day-layout .agenda-item {
  position: relative;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 15px;
  min-height: 64px;
  border: 0;
  padding: 0;
  background: transparent;
}

.agenda-hours {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  font-size: 13px;
  font-weight: 600;
}
.agenda-hours time:last-child { font-size: 12px; font-weight: 400; color: var(--dp-sub); }
.day-layout .agenda-item::before {
  content: '';
  position: absolute;
  left: 59px;
  top: calc(var(--rail-gap) / -2);
  bottom: calc(var(--rail-gap) / -2);
  border-left: 1px solid var(--dp-line);
}
.day-layout .agenda-item:first-child::before { top: 50%; }
.day-layout .agenda-item:last-child::before { bottom: 50%; }
.agenda-hours::after {
  content: '';
  position: absolute;
  top: calc(50% - 4px);
  left: 55px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--activity-ink);
  box-shadow: 0 0 0 3px var(--dp-paper);
}

#app .day-layout .agenda-title-row {
  align-items: center;
  flex-wrap: wrap;
  min-width: 0;
  gap: 3px 6px;
  padding: 10px 12px;
  border-radius: 8px;
  border-inline-start: 3px solid var(--activity-ink);
  background: var(--activity-bg);
  color: var(--activity-ink);
}
#app .day-layout .agenda-name { font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
#app .day-layout .agenda-duration { font-size: 12px; font-weight: 400; color: inherit; }
.agenda-work {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 9px;
  margin-top: 18px;
  border-top: 1px solid var(--dp-grid);
  padding-top: 13px;
  color: var(--dp-sub);
  font-size: 12px;
}

.day-layout .habit-section {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 8px;
}
.day-layout .habit-section > :is(.section-heading, p, label:only-of-type) { grid-column: 1 / -1; }
#app .day-layout .habit-section .section-heading { margin-bottom: 5px; }
#app .day-layout .habit-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 16px;
  border: 1px solid var(--dp-line);
  border-radius: 8px;
  padding: 9px 10px;
  min-height: 46px;
  font-size: 13px;
  font-weight: 550;
}
.day-layout .habit-row :is(svg, small) { flex: none; }
#app .day-layout .habit-row:has(input:checked) {
  border-color: transparent;
  background: var(--dp-select);
  color: var(--dp-accent);
}
#app .day-layout .habit-row:has(input:disabled) { cursor: default; opacity: .75; }
#app .day-layout .habit-row:has(input:enabled):hover { border-color: var(--dp-accent); }
#app .day-layout .habit-row input {
  grid-area: 1 / 2;
  appearance: none;
  border: 1px solid var(--dp-line);
  border-radius: 50%;
  cursor: inherit;
}
#app .day-layout .habit-row input:checked { border-color: var(--dp-accent); background: var(--dp-accent); }
#app .day-layout .habit-check {
  grid-area: 1 / 2;
  justify-self: center;
  pointer-events: none;
  color: var(--dp-on-accent);
}
.habit-row input:not(:checked) + .habit-check { visibility: hidden; }

@container day-panel (max-width: 660px) {
  #app .day-layout :deep(.day-section) { padding: 11px; }
  .day-layout .day-agenda { grid-column: 1 / -1; grid-row: 2; }
  #app .day-layout .agenda { --rail-gap: 9px; }
  #app .day-layout .agenda-item { min-height: 44px; }
  #app .day-layout .habit-section { grid-template-columns: minmax(0, 1fr); }
  #app .day-layout .habit-row { gap: 4px; padding: 7px; }
  #app .day-layout .habit-row > span { gap: 4px; }
}
@container day-panel (max-width: 415px) {
  #app .day-layout :deep(.day-section) { padding: 9px; }
  #app .day-layout .day-title { column-gap: 7px; }
  #app .day-layout .day-title h2 { font-size: 19px; }
  #app .day-layout .day-caption { font-size: 12px; }
  #app .day-layout .habit-count { display: none; }
  #app .day-layout .agenda-title-row { padding: 8px; }
}
</style>
