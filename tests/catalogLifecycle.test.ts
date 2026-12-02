import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { defaultCatalog } from '../src/domain/catalog.ts'
import { localCatalogRepository as catalog } from '../src/repositories/catalogRepository.ts'
import { localChallengeRepository as challenges } from '../src/repositories/challengeRepository.ts'
import { localRepository as planner } from '../src/repositories/plannerRepository.ts'

const start = '2026-11-25'
const range = { start: '2026-01-01', end: '2026-12-31' }
const challenge = { title: '阅读', startDate: start, targetDays: 7 }

function setup(t: TestContext) {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: async (_: string, callback: () => void) => callback(),
  } })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'localStorage')
    Reflect.deleteProperty(navigator, 'locks')
  })
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(start + 'T12:00:00+08:00') })
  return storage
}

function event(id: string, date: string, start: number, activity = 'piano') {
  return { id, date, start, end: start + 30, activity, workException: false }
}

test('day colors round-trip on an older local calendar and stay independent of events', async (t) => {
  const storage = setup(t)
  const existing = event('practice', start, 0)
  storage.setItem('day-planner.state.v2', JSON.stringify({
    catalog: defaultCatalog(),
    planner: { events: [existing], checkins: [] },
    challenges: { challenges: [], checkins: [] },
  }))
  const day = { start, end: start }
  assert.deepEqual((await planner.read(day)).dayColors, {})
  await planner.setDayColor(start, 'teal')
  await planner.setDayColor('2026-11-26', 'blue')
  assert.deepEqual((await planner.read(day)).dayColors, { [start]: 'teal' })
  await planner.setDayColor(start, 'orange')
  assert.deepEqual((await planner.read(range)).dayColors, { [start]: 'orange', '2026-11-26': 'blue' })
  await planner.setDayColor(start, null)
  assert.deepEqual(await planner.read(day), { events: [existing], checkins: [], dayColors: {} })
  assert.deepEqual((await planner.read(range)).dayColors, { '2026-11-26': 'blue' })
})

test('archiving removes only unstarted events in Beijing time, including later today', async (t) => {
  const storage = setup(t)
  storage.setItem('day-planner.catalog.v1', JSON.stringify(defaultCatalog()))
  const retained = [
    event('past', '2026-11-24', 0), event('in-progress', start, 710),
    event('starting-now', start, 720), event('unrelated', '2026-11-26', 0, 'practice'),
  ]
  storage.setItem('day-planner.local.v1', JSON.stringify({ checkins: [], events: [
    ...retained, event('later-today', start, 721), event('tomorrow', '2026-11-26', 0),
  ] }))
  const impact = await catalog.impact('activity', 'piano')
  assert.deepEqual(impact, { events: 5, futureEvents: 2, challenges: 0, checkins: 0 })
  await catalog.changeState('activity', 'piano', 'archive', impact)
  assert.equal(storage.getItem('day-planner.local.v1'), null)
  assert.deepEqual((await planner.read(range)).events, retained)
  await assert.rejects(planner.saveEvent(event('new', start, 0), false), /回收站/)
  await assert.rejects(planner.saveEvent(event('past', start, 0, 'practice'), true), /回收站/)
  await catalog.changeState('activity', 'piano', 'restore')
  assert.deepEqual((await planner.read(range)).events, retained)
  await catalog.changeState('activity', 'piano', 'purge', await catalog.impact('activity', 'piano'))
  assert.deepEqual((await planner.read(range)).events.map((row) => row.id), ['unrelated'])
  assert.equal((await catalog.read()).activities.some((item) => item.id === 'piano'), false)
})

test('habit restoration keeps history and purge only removes the matching linked challenges', async (t) => {
  const storage = setup(t)
  storage.setItem('day-planner.challenges.v1', JSON.stringify({
    challenges: [
      { ...challenge, id: 'legacy' },
      { ...challenge, id: 'other', habitId: 'steps' },
    ],
    checkins: [{ challengeId: 'legacy', date: start }],
  }))
  await challenges.create({ ...challenge, id: 'linked', habitId: 'reading' })
  await planner.setCheckin(start, 'reading', true)
  await planner.setCheckin(start, 'steps', true)
  const impact = await catalog.impact('habit', 'reading')
  assert.deepEqual(impact, { events: 0, futureEvents: 0, challenges: 1, checkins: 1 })
  await catalog.changeState('habit', 'reading', 'archive', impact)
  await assert.rejects(planner.setCheckin(start, 'reading', false), /不可打卡/)
  await assert.rejects(challenges.create({ ...challenge, id: 'blocked', habitId: 'reading' }), /可用/)
  assert.deepEqual(await catalog.impact('habit', 'reading'), impact)
  t.mock.timers.setTime(Date.parse('2026-11-28T00:10:00+08:00'))
  await catalog.changeState('habit', 'reading', 'restore')
  const restored = (await catalog.read()).habits.find((item) => item.id === 'reading')
  assert.deepEqual(restored?.pauses, [{ from: start, to: '2026-11-28' }])
  await assert.rejects(planner.setCheckin('2026-11-27', 'reading', true), /不可打卡/)
  await planner.setCheckin('2026-11-28', 'reading', true)
  await assert.rejects(catalog.changeState('habit', 'reading', 'purge', impact), /CATALOG_IMPACT_CHANGED/)
  await catalog.changeState('habit', 'reading', 'purge', await catalog.impact('habit', 'reading'))
  assert.deepEqual((await planner.read(range)).checkins, [{ date: start, habit: 'steps' }])
  assert.deepEqual((await challenges.read()).challenges.map((row) => row.id), ['legacy', 'other'])
  assert.deepEqual((await challenges.read()).checkins, [{ challengeId: 'legacy', date: start }])
})

test('a failed local migration or stale preview leaves all scheduled events intact', async (t) => {
  const storage = setup(t)
  const later = event('later', start, 1200)
  storage.setItem('day-planner.local.v1', JSON.stringify({ events: [later], checkins: [] }))
  const impact = await catalog.impact('activity', 'piano')
  const failure = t.mock.method(storage, 'setItem', () => { throw new Error('QuotaExceededError') })
  await assert.rejects(catalog.changeState('activity', 'piano', 'archive', impact), /QuotaExceededError/)
  assert.deepEqual((await planner.read(range)).events, [later])
  assert.ok(storage.getItem('day-planner.local.v1'))
  assert.equal((await catalog.read()).activities[0].archivedAt, undefined)
  failure.mock.restore()
  await planner.saveEvent(event('also-later', start, 1320), false)
  await assert.rejects(catalog.changeState('activity', 'piano', 'archive', impact), /CATALOG_IMPACT_CHANGED/)
  assert.equal((await planner.read(range)).events.length, 2)
  const current = await catalog.impact('activity', 'piano')
  t.mock.timers.setTime(Date.parse(start + 'T21:00:00+08:00'))
  await assert.rejects(catalog.changeState('activity', 'piano', 'archive', current), /CATALOG_IMPACT_CHANGED/)
  assert.equal((await planner.read(range)).events.length, 2)
})
