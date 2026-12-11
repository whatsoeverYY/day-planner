<script setup lang="ts">
import { ref, watch } from 'vue'
import { Bookmark, BookmarkX, BookOpen, CircleCheck, Footprints } from '@lucide/vue'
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
  showYear: boolean
  calendarReady: boolean
  dayColorPending: boolean
  pendingHabits: Habit[]
  eventTitle: (event: PlannerEvent) => string
  eventDetails: (event: PlannerEvent) => string
  showsDuration: (id: Activity) => boolean
  activityToneClass: (id: Activity) => string
}>()

const emit = defineEmits<{
  edit: [event: PlannerEvent]
  check: [habit: Habit, checked: boolean]
  mark: [tone: ActivityTone | null]
}>()

const dayPanel = ref<HTMLElement | null>(null)
const dayHeading = ref<HTMLHeadingElement | null>(null)
const markerButton = ref<HTMLButtonElement | null>(null)
const markerOpen = ref(false)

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
  <aside ref="dayPanel" class="day-panel" aria-labelledby="selected-day-title">
    <header class="day-heading">
      <div class="day-heading-row">
        <div>
          <span class="day-caption">{{ day.date === today ? '今天 · ' : '' }}{{ day.weekLabel }}</span>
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

    <section class="day-section" aria-labelledby="day-agenda-title">
      <div class="section-heading">
        <h3 id="day-agenda-title">当天日程</h3>
        <span class="agenda-count">{{ calendarReady ? day.events.length + ' 项' : '—' }}</span>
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
          <span class="agenda-title-row">
            <span class="agenda-name">{{ eventTitle(event) }}</span>
            <span v-if="event.workException" class="agenda-exception">工作时段例外</span>
          </span>
          <span class="agenda-meta">
            <span class="agenda-time">{{ clock(event.start) }}–{{ clock(event.end) }}</span>
            <span v-if="showsDuration(event.activity)" class="agenda-duration">{{ durationLabel(event.end - event.start) }}</span>
          </span>
        </button>
        <p v-if="!day.events.length" class="empty-agenda">{{ calendarReady ? '这一天还没有活动' : '当天日程尚未载入' }}</p>
      </div>
    </section>

    <section class="day-section habit-section" aria-labelledby="day-habits-title">
      <div class="section-heading">
        <h3 id="day-habits-title">当日打卡</h3>
        <span v-if="day.habits.length" class="habit-count" aria-live="polite">
          {{ day.date > today || !calendarReady ? '—' : `${day.checkCount} / ${day.habits.length}` }}
        </span>
      </div>
      <div v-if="day.habits.length && calendarReady" class="habit-progress" aria-hidden="true">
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
      </label>
      <p v-if="!day.habits.length" class="empty-agenda">这一天还没有打卡项目</p>
      <p v-else-if="day.date > today" class="future-hint">到当天后可以打卡</p>
      <p v-else-if="!calendarReady" class="future-hint">打卡状态暂不可用</p>
    </section>

    <slot />

    <section v-if="isWorkday(day.date)" class="phone-work" aria-labelledby="day-work-title">
      <div class="section-heading"><h3 id="day-work-title">工作时段</h3><span>默认避开</span></div>
      <div class="work-pills">
        <span v-for="[start, end] in WORK_BLOCKS" :key="start">{{ clock(start) }}–{{ clock(end) }}</span>
      </div>
    </section>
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
</style>
