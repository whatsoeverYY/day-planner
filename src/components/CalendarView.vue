<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Bookmark } from '@lucide/vue'
import CalendarDayPanel from './CalendarDayPanel.vue'
import CalendarMonthScroll from './CalendarMonthScroll.vue'
import CalendarTimeline from './CalendarTimeline.vue'
import { ACTIVITY_TONES, habitEligibleOn, type ActivityDefinition, type ActivityTone, type HabitDefinition } from '../domain/catalog'
import {
  clock,
  dayLabel,
  durationLabel,
  isDateKey,
  shiftMonth,
  weekDays,
  weekday,
  type Activity,
  type Checkin,
  type DateRange,
  type Habit,
  type PlannerData,
  type PlannerEvent,
  type TimeSelection,
} from '../domain/planner'

const props = defineProps<{
  mode: 'day' | 'week' | 'month'
  mealSummary: string
  selected: string
  today: string
  activities: ActivityDefinition[]
  habits: HabitDefinition[]
  events: PlannerEvent[]
  checkins: Checkin[]
  calendarReady: boolean
  isDateReady: (date: string) => boolean
  loading: boolean
  dayColors: PlannerData['dayColors']
  dayColorPending: boolean
  pendingHabits: Habit[]
}>()

const showMeals = defineModel<boolean>('showMeals', { required: true })

const emit = defineEmits<{
  select: [date: string]
  openDay: [date: string]
  navigate: [offset: number]
  today: []
  monthWindow: [range: DateRange]
  edit: [event: PlannerEvent]
  plan: [selection: TimeSelection]
  check: [habit: Habit, checked: boolean]
  mark: [tone: ActivityTone | null]
}>()

const weekdays = ['日', '一', '二', '三', '四', '五', '六']
const activitiesById = computed(() => new Map(props.activities.map((item) => [item.id, item])))
const legendActivities = computed(() => {
  const scheduled = new Set(props.events.map((event) => event.activity))
  return props.activities.filter((item) => !item.archivedAt || scheduled.has(item.id))
})
const dayPanel = ref<InstanceType<typeof CalendarDayPanel> | null>(null)
const monthScroll = ref<InstanceType<typeof CalendarMonthScroll> | null>(null)
const browsedMonth = ref(props.selected.slice(0, 7))

const eventsByDate = computed(() => {
  const groups = new Map<string, PlannerEvent[]>()
  for (const event of props.events) {
    const group = groups.get(event.date) ?? []
    group.push(event)
    groups.set(event.date, group)
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.start - b.start || a.end - b.end)
  }
  return groups
})

const checksByDate = computed(() => {
  const groups = new Map<string, Set<Habit>>()
  for (const checkin of props.checkins) {
    const group = groups.get(checkin.date) ?? new Set<Habit>()
    group.add(checkin.habit)
    groups.set(checkin.date, group)
  }
  return groups
})

function dateNumber(date: string) {
  return Number(date.slice(-2))
}

function eventTitle(event: PlannerEvent) {
  const name = activitiesById.value.get(event.activity)?.name ?? '未命名活动'
  return event.note ? `${name}(${event.note})` : name
}

function showsDuration(activity: Activity) {
  return activitiesById.value.get(activity)?.showDuration === true
}

function eventSummary(event: PlannerEvent) {
  const title = eventTitle(event)
  return showsDuration(event.activity) ? `${title}，${durationLabel(event.end - event.start)}` : title
}

function eventDetails(event: PlannerEvent) {
  return `${eventSummary(event)}，${clock(event.start)}–${clock(event.end)}${event.workException ? '，工作时段例外' : ''}`
}

function activityToneClass(id: Activity) {
  return 'tone-' + (activitiesById.value.get(id)?.tone ?? 'purple')
}

function describeDay(date: string) {
  const events = eventsByDate.value.get(date) ?? []
  const habits = props.habits.filter((habit) => habitEligibleOn(habit, date))
  const checks = checksByDate.value.get(date)
  const checkCount = habits.filter((habit) => checks?.has(habit.id)).length
  const activityTones = [...new Set(events.map((event) => activityToneClass(event.activity)))]
  const weekLabel = '周' + weekdays[weekday(date)]
  const showCheckCount = date <= props.today && habits.length > 0 && props.isDateReady(date)
  const marker = props.dayColors[date]
  const checkLabel = showCheckCount ? `，打卡 ${checkCount} 项，共 ${habits.length} 项` : ''
  const eventLabel = events.length ? '，' + events.map(eventSummary).join('、') : ''
  return {
    date,
    marker,
    events,
    habits,
    checks,
    checkCount,
    showCheckCount,
    activityTones,
    weekLabel,
    dayNumber: dateNumber(date),
    label: dayLabel(date) + ' ' + weekLabel + eventLabel + checkLabel,
  }
}

const week = computed(() => weekDays(props.selected).map(describeDay))
const selectedDay = computed(() => describeDay(props.selected))
const timelineDays = computed(() => props.mode === 'day' ? [selectedDay.value] : week.value)
const navigationUnit = computed(() => ({ day: '天', week: '周', month: '月' })[props.mode])

const calendarTitle = computed(() => {
  if (props.mode === 'day') {
    return dayLabel(props.selected)
  }
  if (props.mode === 'month') {
    return `${browsedMonth.value.slice(0, 4)} 年 ${Number(browsedMonth.value.slice(5, 7))} 月`
  }
  const first = week.value[0]?.date ?? props.selected
  const last = week.value.at(-1)?.date ?? props.selected
  const endLabel = first.slice(0, 7) === last.slice(0, 7) ? `${dateNumber(last)} 日` : dayLabel(last)
  return `${dayLabel(first)} – ${endLabel}`
})

async function showCompactDay(date: string) {
  emit('openDay', date)
  await nextTick()
  dayPanel.value?.focusHeading()
}

function navigate(offset: number) {
  if (props.mode !== 'month') {
    emit('navigate', offset)
    return
  }
  const target = shiftMonth(browsedMonth.value + '-01', offset)
  if (isDateKey(target)) monthScroll.value?.jumpTo(target)
}

function goToday() {
  if (props.selected === props.today) monthScroll.value?.jumpTo(props.today, true)
  emit('today')
}

// A click already points at a visible week. External changes, such as saving an
// activity on a different date, also need to bring that date into view.
let pickedFromGrid: string | null = null
watch(() => props.selected, (date) => {
  if (date !== pickedFromGrid) monthScroll.value?.jumpTo(date, date === props.today)
  pickedFromGrid = null
})

async function selectMonthDay(date: string) {
  if (date === props.today) {
    goToday()
    return
  }
  if (date !== props.selected) pickedFromGrid = date
  emit('select', date)
  if (window.matchMedia('(max-width: 775px)').matches) {
    await nextTick()
    dayPanel.value?.scrollIntoView()
  }
}
</script>

<template>
  <div class="planner-body">
    <div class="week-panel">
      <div class="week-toolbar">
        <div class="calendar-heading">
          <h2 id="calendar-title">{{ calendarTitle }}</h2>
          <span v-if="mode === 'month' && loading" class="month-loading" role="status">读取中…</span>
        </div>
        <div class="week-actions" role="group" aria-label="切换日期">
          <button
            type="button"
            class="planner-button icon-button"
            :aria-label="'上一' + navigationUnit"
            @click="navigate(-1)"
          >‹</button>
          <button type="button" class="planner-button" @click="goToday">今天</button>
          <button
            type="button"
            class="planner-button icon-button"
            :aria-label="'下一' + navigationUnit"
            @click="navigate(1)"
          >›</button>
        </div>
      </div>

      <div class="calendar" role="group" aria-labelledby="calendar-title">
        <CalendarMonthScroll
          v-if="mode === 'month'" ref="monthScroll" :selected="selected"
          @window="emit('monthWindow', $event)" @browse="browsedMonth = $event.slice(0, 7)"
          v-slot="{ dates, tabDate }"
        >
          <button
            v-for="day in dates.map(describeDay)"
            :key="day.date"
            type="button"
            class="month-day"
            :class="{ 'outside-month': day.date.slice(0, 7) !== browsedMonth }"
            :data-date="day.date"
            :tabindex="day.date === tabDate ? 0 : -1"
            :aria-pressed="day.date === selected"
            :aria-current="day.date === today ? 'date' : undefined"
            :aria-label="day.marker ? day.label + '，' + ACTIVITY_TONES[day.marker] + '书签' : day.label"
            @click="selectMonthDay(day.date)"
          >
            <span class="month-date-row">
              <span class="month-date" :class="{ 'month-first': day.dayNumber === 1 }">
                {{ day.dayNumber === 1 ? Number(day.date.slice(5, 7)) + '月1日' : day.dayNumber }}
              </span>
              <Bookmark v-if="day.marker" class="month-bookmark" :class="'tone-' + day.marker"
                :size="13" fill="currentColor" aria-hidden="true" />
            </span>
            <span v-if="day.events.length" class="month-preview" :data-summary="day.events.length + '项'">
              <span class="month-names">
                <span
                  v-for="event in day.events"
                  :key="event.id"
                  class="month-item"
                  :class="activityToneClass(event.activity)"
                  :title="eventDetails(event)"
                >
                  <span class="month-name">{{ eventTitle(event) }}</span>
                  <span v-if="showsDuration(event.activity)" class="month-duration">{{ event.end - event.start }}分</span>
                </span>
              </span>
              <span class="month-dots" aria-hidden="true">
                <b v-for="tone in day.activityTones" :key="tone" class="tone-dot" :class="tone"></b>
              </span>
            </span>
            <span v-if="day.showCheckCount" class="month-checks">✓ {{ day.checkCount }}/{{ day.habits.length }}</span>
          </button>
        </CalendarMonthScroll>

        <template v-else>
          <div class="day-strip">
            <span class="axis-label">时间</span>
            <button
              v-for="day in week"
              :key="day.date"
              type="button"
              class="date-button"
              :aria-pressed="day.date === selected"
              :aria-current="day.date === today ? 'date' : undefined"
              :aria-label="day.label"
              @click="emit('select', day.date)"
            >
              <span>{{ day.weekLabel }}</span>
              <span class="day-number">{{ day.dayNumber }}</span>
              <span class="date-indicator" aria-hidden="true">
                <b v-for="tone in day.activityTones" :key="tone" class="tone-dot" :class="tone"></b>
              </span>
              <span v-if="day.showCheckCount" class="day-check-count">✓ {{ day.checkCount }}/{{ day.habits.length }}</span>
            </button>
          </div>

          <CalendarTimeline
            :mode="mode"
            :selected="selected"
            :days="timelineDays"
            :event-title="eventTitle"
            :event-details="eventDetails"
            :activity-tone-class="activityToneClass"
            @edit="emit('edit', $event)"
            @plan="emit('plan', $event)"
          />

          <div v-if="mode === 'week'" class="compact-week">
            <button
              v-for="day in week"
              :key="day.date"
              type="button"
              class="compact-day"
              :aria-current="day.date === today ? 'date' : undefined"
              @click="showCompactDay(day.date)"
            >
              <span class="compact-date">{{ day.weekLabel }} {{ day.dayNumber }}</span>
              <span class="compact-items">
                <span v-for="event in day.events" :key="event.id" :title="eventDetails(event)">
                  <b class="tone-dot" :class="activityToneClass(event.activity)" aria-hidden="true"></b>
                  <span class="compact-time">{{ clock(event.start) }}–{{ clock(event.end) }}</span>
                  <span class="compact-event-title">{{ eventTitle(event) }}</span>
                  <span v-if="event.workException">· 例外</span>
                </span>
                <span v-if="!day.events.length" class="compact-time">暂无活动</span>
              </span>
            <span v-if="day.showCheckCount" class="day-check-count">✓ {{ day.checkCount }}/{{ day.habits.length }}</span>
            </button>
          </div>
        </template>
      </div>

      <div v-if="mode !== 'day'" class="calendar-legend" aria-label="日历图例">
        <span v-for="activity in legendActivities" :key="activity.id">
          <b class="tone-dot" :class="'tone-' + activity.tone" aria-hidden="true"></b>{{ activity.name }}
        </span>
        <span v-if="mode === 'week'"><b class="work-key" aria-hidden="true"></b>工作时段</span>
        <span v-if="habits.length">✓ 当日打卡项数</span>
      </div>
    </div>

    <CalendarDayPanel
      ref="dayPanel"
      v-model:show-meals="showMeals"
      v-slot="{ compact }"
      :day-view="mode === 'day'"
      :meal-summary="mealSummary"
      :day="selectedDay"
      :today="today"
      :show-year="mode === 'month' && browsedMonth.slice(0, 4) !== selected.slice(0, 4)"
      :calendar-ready="calendarReady"
      :day-color-pending="dayColorPending"
      :pending-habits="pendingHabits"
      :event-title="eventTitle"
      :event-details="eventDetails"
      :shows-duration="showsDuration"
      :activity-tone-class="activityToneClass"
      @edit="emit('edit', $event)"
      @check="(habit, checked) => emit('check', habit, checked)"
      @mark="emit('mark', $event)"
    >
      <slot :compact="compact" />
    </CalendarDayPanel>
  </div>
</template>

<style scoped>
.calendar-heading {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.planner-window[data-mode=month] .calendar-heading {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}

.month-loading {
  overflow: hidden;
  color: var(--dp-sub);
  font-size: 11px;
}

#app .month-date.month-first {
  display: inline-flex;
  width: auto;
  padding-inline: 2px;
  align-items: center;
  white-space: nowrap;
  font-size: 12px;
  color: var(--dp-accent);
}

#app .month-day[aria-current=date] .month-first {
  color: var(--dp-on-accent);
}

@media (max-width: 560px) {
  #app .month-date.month-first { padding-inline: 0; font-size: 10px; }
  .month-date-row { flex-wrap: wrap; }
}

.month-date-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.month-bookmark {
  flex: none;
  color: var(--activity-ink);
}

.calendar-legend > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

#app .compact-items > span {
  min-width: 0;
  flex-wrap: nowrap;
}

.compact-event-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compact-time,
.compact-event-title + span {
  flex: none;
}
</style>
