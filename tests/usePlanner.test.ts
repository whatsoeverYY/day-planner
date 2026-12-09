import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { effectScope, nextTick, shallowRef } from 'vue'
import { usePlanner } from '../src/composables/usePlanner.ts'
import { defaultCatalog, type ActivityTone } from '../src/domain/catalog.ts'
import { shiftDay, type DateRange, type Habit, type PlannerData, type RecordQuery } from '../src/domain/planner.ts'
import type { PlannerRepository } from '../src/repositories/plannerRepository.ts'

function pendingRead(query: DateRange | RecordQuery) {
  let resolve!: (value: PlannerData) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<PlannerData>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { query, promise, resolve, reject }
}

function setup(t: TestContext) {
  const reads: ReturnType<typeof pendingRead>[] = []
  const writes: { date: string; habit: Habit; checked: boolean }[] = []
  const colorWrites: (ReturnType<typeof Promise.withResolvers<void>> & { date: string; color: ActivityTone | null })[] = []
  const repository: PlannerRepository = {
    read(query) {
      const request = pendingRead(query)
      reads.push(request)
      return request.promise
    },
    setDayColor(date, color) {
      const result = Promise.withResolvers<void>()
      colorWrites.push({ date, color, ...result })
      return result.promise
    },
    async saveEvent() {},
    async deleteEvent() {},
    async setCheckin(date, habit, checked) {
      writes.push({ date, habit, checked })
    },
  }
  const source = shallowRef<PlannerRepository | null>(repository)
  const scope = effectScope()
  t.after(() => scope.stop())
  const planner = scope.run(() => usePlanner(source, shallowRef(defaultCatalog())))!
  return { planner, repository, source, reads, writes, colorWrites }
}

test('check-ins require a successful range read and stay usable during a same-range refresh', async (t) => {
  const { planner, reads, writes } = setup(t)
  assert.equal(planner.calendarReady.value, false)
  await planner.changeCheckin('steps', true)
  assert.deepEqual(writes, [])

  reads[0].reject(new Error('offline'))
  await nextTick()
  assert.match(planner.readError.value, /读取日程失败/)
  assert.equal(planner.calendarReady.value, false)
  await planner.changeCheckin('steps', true)
  assert.deepEqual(writes, [])

  const retry = planner.refresh()
  reads[1].resolve({ events: [], checkins: [], dayColors: {} })
  await retry
  assert.equal(planner.calendarReady.value, true)

  const date = planner.selected.value
  await planner.changeCheckin('steps', true)
  assert.deepEqual(writes, [{ date, habit: 'steps', checked: true }])
  assert.equal(planner.calendarReady.value, true)
  assert.deepEqual(planner.shownCheckins.value, [{ date, habit: 'steps' }])

  reads[2].reject(new Error('offline again'))
  await nextTick()
  assert.equal(planner.calendarReady.value, true)
  assert.deepEqual(planner.shownCheckins.value, [{ date, habit: 'steps' }])

  await planner.changeCheckin('steps', false)
  assert.deepEqual(writes.at(-1), { date, habit: 'steps', checked: false })
  reads[3].resolve({ events: [], checkins: [], dayColors: {} })
  await nextTick()
})

test('late reads and a replacement repository cannot make the current range ready', async (t) => {
  const { planner, repository, source, reads, writes } = setup(t)
  const originalDate = planner.selected.value
  planner.navigate(-1)
  await nextTick()
  const date = planner.selected.value
  assert.notEqual(date, originalDate)

  reads[0].resolve({ events: [], checkins: [{ date: originalDate, habit: 'steps' }], dayColors: {} })
  await nextTick()
  assert.equal(planner.calendarReady.value, false)
  assert.deepEqual(planner.shownCheckins.value, [])
  await planner.changeCheckin('steps', true)
  assert.deepEqual(writes, [])

  reads[1].resolve({ events: [], checkins: [{ date, habit: 'steps' }], dayColors: {} })
  await nextTick()
  assert.equal(planner.calendarReady.value, true)
  assert.deepEqual(planner.shownCheckins.value, [{ date, habit: 'steps' }])

  const sameWeek = reads[1].query
  planner.selectDay(date === sameWeek.start ? sameWeek.end : sameWeek.start)
  await nextTick()
  assert.equal(planner.calendarReady.value, true)
  assert.equal(reads.length, 2)

  source.value = { ...repository }
  assert.equal(planner.calendarReady.value, false)
  await nextTick()
  reads[2].resolve({ events: [], checkins: [], dayColors: {} })
  await nextTick()
  assert.equal(planner.calendarReady.value, true)
})

test('saving an activity outside the current calendar range reads the new range once', async (t) => {
  const { planner, reads } = setup(t)
  reads[0].resolve({ events: [], checkins: [], dayColors: {} })
  await nextTick()
  const date = shiftDay(planner.selected.value, -7)
  planner.openEditor()
  await planner.changeEvent({ date, activity: 'practice', start: 1080, end: 1140, workException: false })
  await nextTick()
  assert.equal(planner.selected.value, date)
  assert.equal(reads.length, 2)
  assert.ok(date >= reads[1].query.start && date <= reads[1].query.end)
  reads[1].resolve({ events: [], checkins: [], dayColors: {} })
  await nextTick()
})

test('a day color stays on its date through selection changes and a stale refresh', async (t) => {
  const { planner, reads, colorWrites } = setup(t)
  const date = planner.selected.value
  const other = date === reads[0].query.start ? reads[0].query.end : reads[0].query.start
  await planner.changeDayColor('blue')
  assert.equal(colorWrites.length, 0)
  const initial = { events: [], checkins: [], dayColors: { [other]: 'green' } } satisfies PlannerData
  reads[0].resolve(initial)
  await nextTick()

  const refresh = planner.refresh(false)
  const save = planner.changeDayColor('blue')
  assert.equal(planner.dayColorPending.value, true)
  assert.equal(planner.shownDayColors.value[date], 'blue')
  await planner.changeDayColor('purple')
  assert.equal(colorWrites.length, 1)
  planner.selectDay(other)
  assert.equal(planner.dayColorPending.value, false)
  assert.equal(planner.shownDayColors.value[other], 'green')
  assert.equal(colorWrites[0].date, date)
  assert.equal(colorWrites[0].color, 'blue')
  colorWrites[0].resolve()
  await save
  reads[1].resolve({ ...initial, dayColors: { [other]: 'green' } })
  await refresh
  assert.equal(planner.shownDayColors.value[date], 'blue')
  reads[2].resolve({ ...initial, dayColors: { [date]: 'blue', [other]: 'green' } })
  await nextTick()
  assert.equal(planner.shownDayColors.value[other], 'green')
})

test('clearing a color restores the old selection on failure and can be retried', async (t) => {
  const { planner, reads, colorWrites } = setup(t)
  const date = planner.selected.value
  reads[0].resolve({ events: [], checkins: [], dayColors: { [date]: 'pink' } })
  await nextTick()
  const clear = planner.changeDayColor(null)
  assert.equal(planner.shownDayColors.value[date], undefined)
  assert.equal(colorWrites[0].color, null)
  colorWrites[0].reject(new Error('offline'))
  await clear
  assert.equal(planner.shownDayColors.value[date], 'pink')
  assert.equal(planner.dayColorPending.value, false)
  assert.match(planner.writeError.value, /日期标记保存失败/)

  const retry = planner.changeDayColor(null)
  colorWrites[1].resolve()
  await retry
  assert.equal(planner.writeError.value, '')
  assert.equal(planner.shownDayColors.value[date], undefined)
  reads[1].resolve({ events: [], checkins: [], dayColors: {} })
  await nextTick()
})

test('scrolling across months retains overlapping ranges, pending reads, and the selected day', async (t) => {
  const { planner, reads, colorWrites } = setup(t)
  const selected = '2025-12-30'
  planner.selectDay(selected)
  planner.mode.value = 'month'
  planner.setMonthWindow({ start: '2025-12-22', end: '2026-01-18' })
  await nextTick()
  assert.deepEqual(reads.slice(1).map(read => read.query), [
    { start: '2025-12-01', end: '2025-12-31' },
    { start: '2026-01-01', end: '2026-01-31' },
  ])
  const event = { id: 'practice-1', date: selected, activity: 'practice', start: 1080, end: 1140, workException: false }
  reads[1].resolve({ events: [event], checkins: [{ date: selected, habit: 'steps' }], dayColors: { [selected]: 'green' } })
  await nextTick()

  planner.setMonthWindow({ start: '2026-01-19', end: '2026-02-15' })
  await nextTick()
  assert.equal(reads.length, 4)
  assert.deepEqual(reads[3].query, { start: '2026-02-01', end: '2026-02-28' })
  assert.equal(planner.selected.value, selected)
  assert.equal(planner.calendarReady.value, true)
  assert.equal(planner.loading.value, true)
  assert.deepEqual(planner.data.value.events, [event])
  assert.deepEqual(planner.shownCheckins.value, [{ date: selected, habit: 'steps' }])
  assert.equal(planner.isDateReady('2026-01-21'), false)

  reads[2].resolve({ events: [], checkins: [], dayColors: { '2026-01-21': 'orange' } })
  reads[3].reject(new Error('offline'))
  await nextTick()
  assert.equal(planner.isDateReady('2026-01-21'), true)
  assert.equal(planner.shownDayColors.value[selected], 'green')
  assert.equal(planner.shownDayColors.value['2026-01-21'], 'orange')
  assert.match(planner.readError.value, /读取日程失败/)
  const retry = planner.refresh()
  assert.equal(reads.length, 5)
  assert.deepEqual(reads[4].query, reads[3].query)
  reads[4].resolve({ events: [], checkins: [], dayColors: {} })
  await retry
  assert.equal(planner.isDateReady('2026-02-10'), true)

  const save = planner.changeDayColor('purple')
  assert.equal(colorWrites[0].date, selected)
  colorWrites[0].resolve()
  await save
  assert.equal(planner.shownDayColors.value[selected], 'purple')
  assert.deepEqual(reads[5].query, reads[1].query)
})

test('jumping to a distant viewport never reads intervening years or reuses obsolete responses', async (t) => {
  const { planner, reads, repository, source } = setup(t)
  planner.selectDay('2024-02-29')
  planner.mode.value = 'month'
  const distant = { start: '2040-09-05', end: '2040-09-25' }
  planner.setMonthWindow(distant)
  await nextTick()
  assert.deepEqual(reads.slice(1).map(read => read.query), [
    { start: '2024-02-01', end: '2024-02-29' },
    { start: '2040-09-01', end: '2040-09-30' },
  ])
  planner.setMonthWindow({ start: '2024-02-05', end: '2024-02-25' })
  await nextTick()
  planner.setMonthWindow(distant)
  await nextTick()
  assert.deepEqual(reads[3].query, reads[2].query)
  reads[3].resolve({ events: [], checkins: [], dayColors: { '2040-09-06': 'blue' } })
  reads[2].resolve({ events: [], checkins: [], dayColors: { '2040-09-06': 'pink' } })
  await nextTick()
  assert.equal(planner.shownDayColors.value['2040-09-06'], 'blue')

  source.value = { ...repository }
  assert.equal(planner.isDateReady('2040-09-06'), false)
  assert.deepEqual(planner.data.value.dayColors, {})
  await nextTick()
  reads[1].resolve({ events: [], checkins: [], dayColors: { '2024-02-29': 'blue' } })
  await nextTick()
  assert.equal(planner.calendarReady.value, false)
  assert.deepEqual(planner.data.value.dayColors, {})
})

test('moving an event between loaded months refreshes both dates and ignores the older responses', async (t) => {
  const { planner, reads } = setup(t)
  const original = { id: 'event-1', date: '2025-12-30', activity: 'practice', start: 1080, end: 1140, workException: false }
  planner.selectDay(original.date)
  planner.mode.value = 'month'
  planner.setMonthWindow({ start: '2025-12-22', end: '2026-01-18' })
  await nextTick()
  const december = { events: [original], checkins: [], dayColors: {} }
  const january = { events: [], checkins: [], dayColors: {} }
  reads[1].resolve(december)
  reads[2].resolve(january)
  await nextTick()

  const older = planner.refresh(false)
  planner.openEditor(original)
  const moved = { ...original, date: '2026-01-03' }
  await planner.changeEvent(moved)
  assert.deepEqual(planner.data.value.events, [moved])
  assert.deepEqual(reads.slice(5).map(read => read.query), [reads[1].query, reads[2].query])
  reads[3].resolve({ events: [original], checkins: [], dayColors: {} })
  reads[4].resolve({ events: [], checkins: [], dayColors: {} })
  await older
  assert.equal(planner.selected.value, moved.date)
  assert.deepEqual(planner.data.value.events, [moved])
})

test('a newly loaded month reconciles an external move with the selected month and its pending refresh', async (t) => {
  const { planner, reads } = setup(t)
  const original = { id: 'moved-on-another-device', date: '2026-01-03', activity: 'practice', start: 1080, end: 1140, workException: false }
  const moved = { ...original, date: '2026-04-02' }
  planner.mode.value = 'month'
  planner.selectDay(original.date)
  await nextTick()
  reads[1].resolve({ events: [original], checkins: [], dayColors: {} })
  await nextTick()
  const older = planner.refresh(false)
  planner.setMonthWindow({ start: moved.date, end: moved.date })
  await nextTick()
  reads[3].resolve({ events: [moved], checkins: [], dayColors: {} })
  await nextTick()
  assert.deepEqual(planner.data.value.events, [moved])

  // The older refresh must not resurrect the January copy after April is evicted.
  planner.setMonthWindow({ start: original.date, end: original.date })
  await nextTick()
  reads[2].resolve({ events: [original], checkins: [], dayColors: {} })
  await older
  assert.deepEqual(planner.data.value.events, [])
  assert.equal(planner.calendarReady.value, true)
})
