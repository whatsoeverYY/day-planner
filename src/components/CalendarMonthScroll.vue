<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onBeforeUpdate, onMounted, onUpdated, ref } from 'vue'
import { dayCount, isDateKey, monthDays, shiftDay, weekDays, WEEKDAYS, type DateRange } from '../domain/planner'

const props = defineProps<{ selected: string }>()
const emit = defineEmits<{
  window: [range: DateRange]
  browse: [date: string]
}>()
defineSlots<{ default(props: { dates: string[]; tabDate: string }): unknown }>()

const weekdays = [...WEEKDAYS.slice(1), WEEKDAYS[0]]
const weekCount = 18
const bufferWeeks = 6
const earliestStart = '0001-01-01' // Monday
const latestStart = shiftDay(weekDays('9999-12-31')[0], -(weekCount - 1) * 7)

function offsetWindow(monday: string, weeks: number) {
  const days = Math.max(1 - dayCount(earliestStart, monday), Math.min(weeks * 7, dayCount(monday, latestStart) - 1))
  return shiftDay(monday, days)
}

const firstOfMonth = (date: string) => date.slice(0, 7) + '-01'
const firstWeek = ref(offsetWindow(weekDays(firstOfMonth(props.selected))[0], -bufferWeeks))
const weeks = computed(() => Array.from({ length: weekCount }, (_, index) =>
  weekDays(shiftDay(firstWeek.value, index * 7))))
const tabDate = ref(props.selected)
const viewport = ref<HTMLElement | null>(null)
const header = ref<HTMLElement | null>(null)
const rows = ref<HTMLElement | null>(null)
const overview = ref<{ start: string; end: string; weekCount: number } | null>(null)
let browsedMonth = ''
let frame = 0
let positioning = 0
let resizeObserver: ResizeObserver | undefined
let measuredWidth = 0
let measuredHeight = 0

function publishWindow() {
  emit('window', { start: firstWeek.value, end: weeks.value[weekCount - 1].at(-1)! })
}

function moveWindow(start: string) {
  if (start === firstWeek.value) return
  firstWeek.value = start
  publishWindow()
}

function rowFor(week: string) {
  return rows.value?.querySelector<HTMLElement>(`[data-week="${week}"]`)
}

function focusDate(date: string) {
  rows.value?.querySelector<HTMLElement>(`[data-date="${date}"]`)?.focus({ preventScroll: true })
}

function indexAt(y: number) {
  const children = rows.value!.children
  let index = 0
  while (index + 1 < children.length && (children[index + 1] as HTMLElement).offsetTop <= y) index++
  return index
}

function topIndex() {
  // Focus outlines can nudge native scrolling by a few pixels at a week boundary.
  return indexAt(viewport.value!.scrollTop + header.value!.offsetHeight + 8)
}

function browse(date: string) {
  const month = firstOfMonth(date)
  if (month !== browsedMonth) {
    browsedMonth = month
    emit('browse', month)
  }
}

// A week containing the first of a month introduces that month at the top.
// An explicit jump to a late-month date keeps its own month until that week leaves.
let jumpWeek = ''
let pinnedWeek = ''
let pinnedScrollTop = 0
function inspectScroll() {
  if (positioning || !viewport.value || !rows.value?.childElementCount) return
  const firstIndex = topIndex()
  const lastIndex = indexAt(viewport.value.scrollTop + viewport.value.clientHeight - 1)
  const days = weeks.value[firstIndex]
  const first = days[0]
  const end = weeks.value[lastIndex].at(-1)!
  if (first !== jumpWeek) {
    jumpWeek = ''
    browse(days.at(-1)!)
  }
  if (tabDate.value < first || tabDate.value > end) {
    tabDate.value = props.selected >= first && props.selected <= end ? props.selected : first
    // Keep keyboard paging inside the calendar when its focused week scrolls away.
    if (rows.value.contains(document.activeElement)) focusDate(tabDate.value)
  }
  rememberAnchor()
  if (firstIndex < 3) moveWindow(offsetWindow(firstWeek.value, -bufferWeeks))
  else if (lastIndex >= weekCount - 3) moveWindow(offsetWindow(firstWeek.value, bufferWeeks))
}

function scheduleInspection() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    inspectScroll()
  })
}

// Capture the actual visible week before Vue adds/removes weeks or fills their
// activities. Week heights are content-driven, so counting pixels per week can drift.
let anchor: { week: string; offset: number } | null = null
function rememberAnchor() {
  if (positioning || !viewport.value || !rows.value?.childElementCount) return
  const row = rows.value.children[topIndex()] as HTMLElement
  anchor = { week: row.dataset.week!, offset: row.offsetTop - viewport.value.scrollTop }
}

function revealRow(row: HTMLElement) {
  const view = viewport.value!
  const top = row.offsetTop - header.value!.offsetHeight
  const bottom = row.offsetTop + row.offsetHeight - view.clientHeight
  if (top < view.scrollTop) view.scrollTop = top
  else if (bottom > view.scrollTop) view.scrollTop = Math.min(top, bottom)
}

function fitEventPreviews() {
  if (!overview.value || !rows.value) return
  const previews = rows.value.querySelectorAll<HTMLElement>('.overview-week .month-preview')
  const overflow = Array.from(previews, preview =>
    preview.scrollHeight > preview.clientHeight + 1 || preview.scrollWidth > preview.clientWidth + 1
  )
  previews.forEach((preview, index) => preview.toggleAttribute('data-overflow', overflow[index]))
}

function restoreAnchor() {
  if (positioning || !anchor || !viewport.value) return
  const row = rowFor(anchor.week)
  if (row) {
    const delta = row.offsetTop - viewport.value.scrollTop - anchor.offset
    if (Math.abs(delta) >= 0.5) viewport.value.scrollTop += delta
  }
  // A late data response can make a week near the month's end leave the screen.
  if (pinnedWeek) {
    const target = rowFor(pinnedWeek)
    if (target) revealRow(target)
    pinnedScrollTop = viewport.value.scrollTop
    jumpWeek = (rows.value!.children[topIndex()] as HTMLElement).dataset.week!
  }
  rememberAnchor()
}
onBeforeUpdate(rememberAnchor)
onUpdated(() => {
  restoreAnchor()
  fitEventPreviews()
})

function onScroll() {
  const view = viewport.value!
  // Some browsers clamp the scroll position before firing ResizeObserver.
  // Wait for the observer to restore the pre-resize anchor in that case.
  if (view.clientWidth !== measuredWidth || view.clientHeight !== measuredHeight) return
  if (pinnedWeek && Math.abs(view.scrollTop - pinnedScrollTop) > 0.5) pinnedWeek = ''
  rememberAnchor()
  scheduleInspection()
}

async function jumpTo(date: string, showWholeMonth = false) {
  if (!isDateKey(date)) return
  const request = ++positioning
  const week = weekDays(date)[0]
  const month = showWholeMonth ? monthDays(date) : []
  const start = month[0] ?? week
  overview.value = showWholeMonth ? { start, end: month.at(-1)!, weekCount: Math.ceil(month.length / 7) } : null
  browse(date)
  moveWindow(offsetWindow(start, -bufferWeeks))
  await nextTick()
  const first = rowFor(start)
  const view = viewport.value
  if (request !== positioning || !view || !first) return
  view.scrollTop = first.offsetTop - header.value!.offsetHeight
  if (showWholeMonth) view.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  pinnedWeek = start
  pinnedScrollTop = view.scrollTop
  jumpWeek = (rows.value!.children[topIndex()] as HTMLElement).dataset.week!
  tabDate.value = date
  positioning = 0
  inspectScroll()
}

defineExpose({ jumpTo })

const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
function moveFocus(event: KeyboardEvent) {
  const from = (event.target as HTMLElement).closest<HTMLElement>('[data-date]')?.dataset.date
  const step = steps[event.key]
  if (!from || !step || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  const date = shiftDay(from, step)
  if (!isDateKey(date)) return
  const focus = () => {
    focusDate(date)
    const row = rowFor(weekDays(date)[0])
    if (row) revealRow(row)
  }
  if (rowFor(weekDays(date)[0])) focus()
  else void jumpTo(date).then(focus)
}

function rememberFocus(event: FocusEvent) {
  const date = (event.target as HTMLElement).closest<HTMLElement>('[data-date]')?.dataset.date
  if (date) {
    pinnedWeek = ''
    tabDate.value = date
  }
}

onMounted(() => {
  publishWindow()
  void jumpTo(props.selected, true)
  resizeObserver = new ResizeObserver(() => {
    measuredWidth = viewport.value!.clientWidth
    measuredHeight = viewport.value!.clientHeight
    restoreAnchor()
    fitEventPreviews()
    scheduleInspection()
  })
  resizeObserver.observe(viewport.value!)
})
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div ref="viewport" class="month-scroll" :style="{ '--overview-weeks': overview?.weekCount }" @scroll.passive="onScroll"
    @keydown="moveFocus" @focusin="rememberFocus">
    <div ref="header" class="month-grid month-weekdays">
      <span v-for="name in weekdays" :key="name" class="month-weekday">周{{ name }}</span>
    </div>
    <div ref="rows">
      <div v-for="dates in weeks" :key="dates[0]" class="month-grid" :data-week="dates[0]"
        :class="{ 'overview-week': overview && dates[0] >= overview.start && dates[0] <= overview.end }">
        <slot :dates="dates" :tab-date="tabDate" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.month-scroll {
  --weekday-height: 2rem;
  --toolbar-space: 4.25rem;
  --preferred-height: min(64svh, 555px);
  --scroll-height: clamp(
    var(--preferred-height),
    var(--weekday-height) + var(--overview-weeks, 0) * 64px,
    100svh - var(--toolbar-space)
  );
  position: relative;
  overflow-y: auto;
  overflow-anchor: none;
  scrollbar-width: none;
  height: var(--scroll-height);
  scroll-margin-block-start: var(--toolbar-space);
  scroll-padding-top: var(--weekday-height);
}

.month-scroll::-webkit-scrollbar { display: none; }

.month-weekdays {
  height: var(--weekday-height);
  align-items: center;
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--dp-paper);
}

.overview-week {
  height: calc((var(--scroll-height) - var(--weekday-height)) / var(--overview-weeks));
  grid-template-rows: minmax(0, 1fr);
}

@media (max-width: 560px) {
  .month-scroll { --preferred-height: min(55svh, 400px); }
}
</style>
