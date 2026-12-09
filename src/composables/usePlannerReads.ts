import { computed, reactive, shallowReactive, shallowRef, watch, type Ref } from 'vue'
import { isDateKey, type DateRange, type PlannerData, type RecordQuery } from '../domain/planner.ts'
import type { PlannerRepository } from '../repositories/plannerRepository'

type Query = DateRange | RecordQuery

interface RangeRead {
  query: Query
  data: PlannerData | null
  version: number
  movedWhileReading: Set<string> | null
  loading: boolean
  failed: boolean
}

export function containsDate(range: DateRange, date: string) {
  return range.start <= date && date <= range.end
}

export function usePlannerReads(repository: Readonly<Ref<PlannerRepository | null>>, queries: Readonly<Ref<Query[]>>) {
  const entries = shallowReactive(new Map<string, RangeRead>())
  let nextVersion = 0
  const cachedSource = shallowRef<PlannerRepository | null>(null)
  const keyedQueries = computed(() => new Map(queries.value.map(query => [JSON.stringify(query), query])))
  const rangeKey = computed(() => [...keyedQueries.value.keys()].join('\n'))
  const active = computed(() => cachedSource.value === repository.value
    ? [...keyedQueries.value.keys()].map(key => entries.get(key)).filter((entry): entry is RangeRead => !!entry)
    : [])
  const data = computed<PlannerData>(() => {
    const results = active.value.flatMap(entry => entry.data ? [entry.data] : [])
    return {
      events: results.flatMap(result => result.events),
      checkins: results.flatMap(result => result.checkins),
      dayColors: Object.assign({}, ...results.map(result => result.dayColors)),
    }
  })
  const loading = computed(() => active.value.some(entry => entry.loading))
  const readError = computed(() => active.value.some(entry => entry.failed) ? '读取日程失败。请检查网络后重试。' : '')

  function isDateReady(date: string) {
    return active.value.some(entry => entry.data && !('kind' in entry.query) && containsDate(entry.query, date))
  }

  // An event can move between two month reads, including from another device.
  // Keep its newest observed location even if the older request finishes last.
  function storeResult(entry: RangeRead, result: PlannerData, version: number) {
    if (entry.movedWhileReading?.size) {
      const moved = entry.movedWhileReading
      result = { ...result, events: result.events.filter(event => !moved.has(event.id)) }
    }
    if (result.events.length && active.value.length > 1) {
      const incoming = new Set(result.events.map(event => event.id))
      for (const other of active.value) {
        if (other === entry) continue
        if (other.version < version && other.movedWhileReading) {
          for (const id of incoming) other.movedWhileReading.add(id)
        }
        if (other.data?.events.some(event => incoming.has(event.id))) {
          other.data.events = other.data.events.filter(event => !incoming.has(event.id))
        }
      }
    }
    entry.data = result
  }

  async function read(source: PlannerRepository, entry: RangeRead, showLoading: boolean) {
    const version = ++nextVersion
    entry.version = version
    entry.movedWhileReading = new Set()
    entry.failed = false
    if (showLoading) entry.loading = true
    try {
      const result = await source.read(entry.query)
      if (version === entry.version && active.value.includes(entry)) storeResult(entry, result, version)
    } catch {
      if (version === entry.version) entry.failed = true
    } finally {
      if (version === entry.version) {
        entry.loading = false
        entry.movedWhileReading = null
      }
    }
  }

  watch([repository, rangeKey], ([source]) => {
    if (source !== cachedSource.value) {
      entries.clear()
      cachedSource.value = source
    }
    for (const key of entries.keys()) {
      if (!keyedQueries.value.has(key)) entries.delete(key)
    }
    if (!source) return
    for (const [key, query] of keyedQueries.value) {
      if (entries.has(key) || !isDateKey(query.start) || !isDateKey(query.end) || query.start > query.end) continue
      const entry = reactive<RangeRead>({ query, data: null, version: 0, movedWhileReading: null, loading: false, failed: false })
      entries.set(key, entry)
      void read(source, entry, true)
    }
  }, { immediate: true })

  function entriesFor(dates?: string[]) {
    return active.value.filter(entry => !dates || dates.some(date => containsDate(entry.query, date)))
  }

  function updateDates(dates: string[], update: (result: PlannerData, query: Query) => void) {
    for (const entry of entriesFor(dates)) {
      if (entry.data && !('kind' in entry.query)) update(entry.data, entry.query)
    }
  }

  async function refresh(showLoading = true, dates?: string[]) {
    const source = repository.value
    if (!source) return
    let targets = entriesFor(dates)
    if (showLoading && readError.value) targets = targets.filter(entry => entry.failed)
    await Promise.all(targets.map(entry => read(source, entry, showLoading)))
  }

  return { data, loading, readError, isDateReady, updateDates, refresh }
}
