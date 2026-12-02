import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { eligibleHabitDays, habitEligibleOn, type HabitDefinition } from '../src/domain/catalog.ts'
import { monthDays, overlapsWork, shiftMonth, todayInBeijing, validateEvent, weekDays } from '../src/domain/planner.ts'
import { cloudRepository } from '../src/repositories/plannerRepository.ts'

test('cloud day colors use the owner and date for reads, replacement and reset', async () => {
  const day = '2026-12-01'
  const requests: { url: URL; method: string; body?: unknown }[] = []
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      if (!url.pathname.endsWith('/planner_day_colors')) return Response.json([])
      requests.push({ url, method: init!.method!, body: init?.body && JSON.parse(String(init.body)) })
      if (init?.method === 'GET') return Response.json([{ day_date: day, tone: 'orange' }])
      return new Response(null, { status: 204 })
    } },
  })
  const repo = cloudRepository(client, 'owner')
  await repo.setDayColor(day, 'orange')
  assert.equal(requests[0].method, 'POST')
  assert.equal(requests[0].url.searchParams.get('on_conflict'), 'user_id,day_date')
  assert.deepEqual(requests[0].body, { user_id: 'owner', day_date: day, tone: 'orange' })
  const range = { start: day, end: '2026-12-31' }
  assert.deepEqual((await repo.read(range)).dayColors, { [day]: 'orange' })
  assert.equal(requests[1].url.searchParams.get('user_id'), 'eq.owner')
  assert.deepEqual(requests[1].url.searchParams.getAll('day_date'), ['gte.' + day, 'lte.' + range.end])
  await repo.setDayColor(day, null)
  assert.equal(requests[2].method, 'DELETE')
  assert.equal(requests[2].url.searchParams.get('user_id'), 'eq.owner')
  assert.equal(requests[2].url.searchParams.get('day_date'), 'eq.' + day)
  await repo.read({ ...range, kind: 'habit', item: 'reading' })
  assert.equal(requests.length, 3)
})

test('cloud events save, read and clear the full note', async () => {
  const event = {
    id: 'practice-session', activity: 'practice', date: '2026-11-29',
    start: 600, end: 660, workException: false, note: '复习上次的曲目\n练习第 3–5 小节',
  }
  let stored: Record<string, unknown> = {}
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      if (init?.method === 'POST') {
        stored = JSON.parse(String(init.body))
        return new Response(null, { status: 201 })
      }
      if (init?.method === 'PATCH') {
        Object.assign(stored, JSON.parse(String(init.body)))
        return Response.json({ id: event.id })
      }
      const columns = new URL(String(input)).searchParams.get('select')!.split(',')
      return Response.json([Object.fromEntries(columns.map((column) => [column, stored[column]]))])
    } },
  })
  const repository = cloudRepository(client, 'owner')
  const query = { kind: 'activity' as const, item: event.activity, start: event.date, end: event.date }
  await repository.saveEvent(event, false)
  assert.deepEqual((await repository.read(query)).events, [event])
  await repository.saveEvent({ ...event, note: '' }, true)
  assert.equal((await repository.read(query)).events[0].note, '')
})

test('only positive intersections with Monday–Friday work windows need an exception', () => {
  const monday = '2026-11-09'
  assert.equal(overlapsWork(monday, 540, 570), false)
  assert.equal(overlapsWork(monday, 570, 571), true)
  assert.equal(overlapsWork(monday, 690, 780), false)
  assert.equal(overlapsWork(monday, 765, 795), true)
  assert.equal(overlapsWork(monday, 1080, 1140), false)
  assert.equal(overlapsWork('2026-11-14', 780, 840), false)
  const draft = { date: monday, activity: 'piano' as const, start: 765, end: 795, workException: false }
  assert.match(validateEvent(draft), /工作时段例外/)
  assert.equal(validateEvent({ ...draft, workException: true }), '')
})

test('calendar date math uses Beijing dates and Monday starts across month boundaries', () => {
  assert.equal(todayInBeijing(new Date('2026-11-09T16:00:00Z')), '2026-11-10')
  assert.equal(weekDays('2026-11-01')[0], '2026-10-26')
  const month = monthDays('2026-11-10')
  assert.equal(month[0], '2026-10-26')
  assert.equal(month.at(-1), '2026-12-06')
  assert.equal(shiftMonth('2028-01-31', 1), '2028-02-29')
})

test('habit totals exclude only full paused days across repeated archives and restores', () => {
  const habit: HabitDefinition = {
    id: 'reading', name: '阅读', startDate: '2026-11-02',
    pauses: [
      { from: '2026-11-03', to: '2026-11-06' },
      { from: '2026-11-06', to: '2026-11-06' },
      { from: '2026-11-08', to: null },
    ],
  }
  assert.equal(eligibleHabitDays(habit, '2026-11-01', '2026-11-30'), 5)
  assert.equal(eligibleHabitDays(habit, '2026-11-04', '2026-11-05'), 0)
  assert.equal(eligibleHabitDays(habit, '2026-11-05', '2026-11-07'), 2)
  assert.equal(eligibleHabitDays(habit, '2026-11-09', '2026-11-09'), 0)
  for (const day of ['02', '03', '06', '07', '08']) assert.ok(habitEligibleOn(habit, '2026-11-' + day))
  for (const day of ['01', '04', '05', '09']) assert.equal(habitEligibleOn(habit, '2026-11-' + day), false)
})
