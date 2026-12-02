import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { habitEligibleOn, type ActivityTone, type PlannerCatalog } from '../domain/catalog.ts'
import {
  isDateKey, monthDays, shiftDay, shiftMonth, todayInBeijing, validateEvent, weekDays,
  type DateRange, type EventDraft, type Habit, type PlannerData, type PlannerEvent,
  type PlannerMode, type RecordQuery, type TimeSelection,
} from '../domain/planner.ts'
import type { PlannerRepository } from '../repositories/plannerRepository'

export function usePlanner(
  repository: Readonly<Ref<PlannerRepository | null>>,
  catalog: Readonly<Ref<PlannerCatalog>>,
) {
  const today = ref(todayInBeijing())
  const selected = ref(today.value)
  const mode = ref<PlannerMode>('week')
  const calendarVisible = computed(() => mode.value === 'day' || mode.value === 'week' || mode.value === 'month')
  const recordQuery = ref<RecordQuery>({
    kind: 'activity', item: 'practice', start: shiftDay(today.value, -6), end: today.value,
  })
  watch(catalog, ({ activities, habits }) => {
    if (!activities.length && !habits.length) return
    const { kind, item } = recordQuery.value
    if ((kind === 'activity' ? activities : habits).some((entry) => entry.id === item)) return
    const nextKind = habits.length && (kind === 'habit' || !activities.length) ? 'habit' : 'activity'
    const items = nextKind === 'habit' ? habits : activities
    const next = items.find((entry) => !entry.archivedAt) ?? items[0]
    recordQuery.value = { ...recordQuery.value, kind: nextKind, item: next.id }
  }, { immediate: true })
  const calendarRange = computed<DateRange>(() => {
    const days = mode.value === 'month' ? monthDays(selected.value) : weekDays(selected.value)
    return { start: days[0], end: days[days.length - 1] }
  })
  const range = computed(() => {
    if (mode.value === 'records') {
      const { kind, item } = recordQuery.value
      const items = kind === 'activity' ? catalog.value.activities : catalog.value.habits
      return items.some((entry) => entry.id === item) ? recordQuery.value : null
    }
    return calendarVisible.value ? calendarRange.value : null
  })
  const rangeKey = computed(() => JSON.stringify(range.value))
  const data = ref<PlannerData>({ events: [], checkins: [], dayColors: {} })
  const loadedQuery = shallowRef<{ source: PlannerRepository; key: string } | null>(null)
  const calendarReady = computed(() =>
    calendarVisible.value && loadedQuery.value !== null &&
    loadedQuery.value.source === repository.value && loadedQuery.value.key === rangeKey.value,
  )
  const loading = ref(false)
  const readError = ref('')
  const writeError = ref('')
  let readRequest = 0

  async function refresh(showLoading = true) {
    const request = ++readRequest
    const source = repository.value
    const query = range.value
    const key = rangeKey.value
    readError.value = ''
    if (source && showLoading) loading.value = true
    if (!source || !query || !isDateKey(query.start) || !isDateKey(query.end) || query.start > query.end) {
      loading.value = false
      return
    }
    const isCurrentRead = () => request === readRequest && source === repository.value && key === rangeKey.value
    try {
      const result = await source.read(query)
      if (isCurrentRead()) {
        data.value = result
        loadedQuery.value = { source, key }
      }
    } catch {
      if (isCurrentRead()) readError.value = '读取日程失败。请检查网络后重试。'
    } finally {
      if (isCurrentRead()) loading.value = false
    }
  }

  watch([repository, rangeKey], () => {
    loadedQuery.value = null
    data.value = { events: [], checkins: [], dayColors: {} }
    writeError.value = ''
    void refresh()
  }, { immediate: true })

  function selectDay(date: string) {
    if (isDateKey(date)) selected.value = date
  }

  function openDay(date: string) {
    selectDay(date)
    mode.value = 'day'
  }

  function navigate(offset: number) {
    const next = mode.value === 'month'
      ? shiftMonth(selected.value, offset)
      : shiftDay(selected.value, offset * (mode.value === 'week' ? 7 : 1))
    selectDay(next)
  }

  const editor = shallowRef<{ id: string; event: PlannerEvent | null; selection?: TimeSelection } | null>(null)
  const editorEvents = shallowRef<PlannerEvent[] | null>(null)
  const editorError = ref('')
  const saving = ref(false)
  let editorRequest = 0

  function openEditor(event: PlannerEvent | null = null, selection?: TimeSelection) {
    if (editor.value) return
    editorEvents.value = null
    editorError.value = ''
    editor.value = { id: event?.id ?? crypto.randomUUID(), event, selection }
  }

  function planSelection(selection: TimeSelection) {
    selectDay(selection.date)
    openEditor(null, selection)
  }

  function closeEditor() {
    editorRequest++
    editor.value = null
  }

  async function loadEditorDate(date: string) {
    const request = ++editorRequest
    editorEvents.value = null
    const source = repository.value
    if (!source || !isDateKey(date) || (date >= calendarRange.value.start && date <= calendarRange.value.end)) return
    try {
      const result = await source.read({ start: date, end: date })
      if (request === editorRequest) editorEvents.value = result.events
    } catch {
      // Work-hour validation still applies when other events cannot be loaded.
    }
  }

  async function changeEvent(draft: EventDraft | null) {
    const source = repository.value
    const currentEditor = editor.value
    if (!source || !currentEditor || saving.value) return
    editorError.value = draft ? validateEvent(draft) : ''
    if (draft && !catalog.value.activities.some((item) => item.id === draft.activity && !item.archivedAt)) {
      editorError.value = '请选择正在使用的活动类型。'
    }
    if (editorError.value) return
    saving.value = true
    try {
      if (draft) {
        const event = { ...draft, id: currentEditor.id }
        await source.saveEvent(event, Boolean(currentEditor.event))
        if (source !== repository.value) return
        data.value.events = data.value.events.filter((row) => row.id !== event.id).concat(event)
      } else {
        await source.deleteEvent(currentEditor.id)
        if (source !== repository.value) return
        data.value.events = data.value.events.filter((row) => row.id !== currentEditor.id)
      }
      const previousRange = rangeKey.value
      if (draft) selectDay(draft.date)
      closeEditor()
      if (rangeKey.value === previousRange) void refresh(false)
    } catch (error) {
      if (source !== repository.value) return
      editorError.value = error instanceof Error && error.message.startsWith('这条活动')
        ? error.message
        : draft ? '保存活动失败，请重试。' : '删除活动失败，请重试。'
    } finally {
      saving.value = false
    }
  }

  const pendingChecks = ref(new Map<string, { date: string; habit: Habit; checked: boolean; token: symbol }>())
  const checkinRevision = ref(0)
  const pendingHabits = computed(() =>
    [...pendingChecks.value.values()].filter(({ date }) => date === selected.value).map(({ habit }) => habit),
  )
  const shownCheckins = computed(() => {
    const items = data.value.checkins.filter((row) => !pendingChecks.value.has(row.date + ':' + row.habit))
    for (const { date, habit, checked } of pendingChecks.value.values()) {
      if (checked) items.push({ date, habit })
    }
    return items
  })

  async function changeCheckin(habit: Habit, checked: boolean) {
    const source = repository.value
    const date = selected.value
    const pendingKey = date + ':' + habit
    if (!source || !calendarReady.value || date > today.value || pendingChecks.value.has(pendingKey)) return
    if (!catalog.value.habits.some((item) => item.id === habit && !item.archivedAt && habitEligibleOn(item, date))) return
    writeError.value = ''
    const update = { date, habit, checked, token: Symbol() }
    pendingChecks.value.set(pendingKey, update)
    try {
      await source.setCheckin(date, habit, checked)
      if (source !== repository.value) return
      data.value.checkins = data.value.checkins.filter((row) => row.date !== date || row.habit !== habit)
      if (checked) data.value.checkins.push({ date, habit })
      checkinRevision.value++
      void refresh(false)
    } catch {
      if (source === repository.value) writeError.value = '打卡保存失败，请重试。'
    } finally {
      if (pendingChecks.value.get(pendingKey)?.token === update.token) pendingChecks.value.delete(pendingKey)
    }
  }

  const pendingDayColors = ref(new Map<string, ActivityTone | null>())
  const dayColorPending = computed(() => pendingDayColors.value.has(selected.value))
  const shownDayColors = computed(() => {
    const colors = { ...data.value.dayColors }
    for (const [date, color] of pendingDayColors.value) {
      if (color === null) delete colors[date]
      else colors[date] = color
    }
    return colors
  })

  async function changeDayColor(color: ActivityTone | null) {
    const source = repository.value
    const date = selected.value
    const pending = pendingDayColors.value
    if (!source || !calendarReady.value || pending.has(date) || (data.value.dayColors[date] ?? null) === color) return
    writeError.value = ''
    pending.set(date, color)
    const isCurrentWrite = () => source === repository.value && pending === pendingDayColors.value
    try {
      await source.setDayColor(date, color)
      const { start, end } = calendarRange.value
      if (!isCurrentWrite() || !calendarVisible.value || date < start || date > end) return
      if (color === null) delete data.value.dayColors[date]
      else data.value.dayColors[date] = color
      void refresh(false)
    } catch {
      if (isCurrentWrite()) writeError.value = `${date} 的日期标记保存失败，请重试。`
    } finally {
      pending.delete(date)
    }
  }

  watch(repository, () => {
    pendingChecks.value.clear()
    pendingDayColors.value = new Map()
  })

  function updateToday() {
    today.value = todayInBeijing()
  }

  return {
    today, selected, mode, calendarVisible, recordQuery,
    data, loading, readError, writeError, calendarReady, pendingHabits, shownCheckins, checkinRevision,
    shownDayColors, dayColorPending, changeDayColor,
    editor, editorEvents, editorError, saving,
    refresh, updateToday, selectDay, openDay, navigate,
    openEditor, planSelection, closeEditor, loadEditorDate, changeEvent, changeCheckin,
  }
}
