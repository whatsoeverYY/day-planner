import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { defaultCatalog } from '../src/domain/catalog.ts'
import { entryFromFood, totalCalories, type Food } from '../src/domain/meals.ts'
import { cloudMealRepository, localMealRepository as meals, MealConflictError } from '../src/repositories/mealRepository.ts'
import { localRepository as planner } from '../src/repositories/plannerRepository.ts'

const date = '2026-12-11'
const milk: Food = {
  id: 'milk', name: '牛奶', unit: 'ml', amount: 250, calories: 150,
  meals: ['breakfast', 'snack'], rating: 'recommended',
}
const egg: Food = { ...milk, id: 'egg', name: '鸡蛋', unit: '个', amount: 1, calories: 75 }

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(date + 'T00:30:00+08:00') })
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
  return storage
}

test('an existing calendar gains an empty food list; catalog and goal changes never create entries', async (t) => {
  const storage = setup(t)
  const calendar = { events: [], checkins: [{ date, habit: 'reading' }], dayColors: { [date]: 'pink' } }
  storage.setItem('day-planner.state.v2', JSON.stringify({
    catalog: defaultCatalog(), planner: calendar, challenges: { challenges: [], checkins: [] },
  }))
  assert.deepEqual(await meals.readFoods(), [])
  assert.equal(await meals.readGoal(), null)
  await meals.saveFood(milk, false)
  await meals.saveFood(milk, false)
  await assert.rejects(meals.saveFood({ ...milk, calories: 200 }, false), /食物/)
  await meals.setGoal(1550)
  await assert.rejects(meals.setGoal(0))
  assert.equal(await meals.readGoal(), 1550)
  assert.deepEqual(await meals.readFoods(), [milk])
  assert.deepEqual(await meals.readEntries(date), [])
  await meals.setGoal(null)
  assert.equal(await meals.readGoal(), null)
  assert.deepEqual(await planner.read({ start: date, end: date }), calendar)
})

test('a meal is atomic, retryable and independent of later food changes', async (t) => {
  const storage = setup(t)
  await meals.saveFood(milk, false)
  const drink = { ...entryFromFood(milk, date, 'breakfast'), amount: 200 }
  const side = entryFromFood(egg, date, 'breakfast')
  await assert.rejects(meals.addEntries([drink, { ...side, date: '2026-12-12' }]))
  assert.deepEqual(await meals.readEntries(date), [])
  const failure = t.mock.method(storage, 'setItem', () => { throw new Error('QuotaExceededError') })
  await assert.rejects(meals.addEntries([drink, side]), /QuotaExceededError/)
  failure.mock.restore()
  assert.deepEqual(await meals.readEntries(date), [])
  await meals.addEntries([drink, side])
  await meals.addEntries([drink, side])
  await assert.rejects(meals.addEntries([{ ...drink, amount: 100 }, side]), new RegExp(date))
  await meals.saveFood({ ...milk, calories: 200 }, true)
  await meals.deleteFood(milk.id)
  await assert.rejects(meals.saveFood(milk, true), /已删除/)
  assert.deepEqual(await meals.readEntries(date), [drink, side])
  assert.equal(totalCalories(await meals.readEntries(date)), 195)
  const moved = { ...drink, date: '2026-12-10', amount: 125, meal: 'lunch' as const }
  await meals.updateEntry(moved)
  assert.deepEqual(await meals.readEntries(date), [side])
  assert.deepEqual(await meals.readEntries(moved.date), [moved])
  await meals.deleteEntry(side.id)
  await assert.rejects(meals.updateEntry(side), /已删除/)
  await assert.rejects(meals.addEntries([moved, { ...side, date: moved.date, meal: moved.meal }]), MealConflictError)
  assert.deepEqual(await meals.readEntries(moved.date), [moved])
  assert.deepEqual(await meals.readEntries(date), [])
})

function selectedRows(url: URL, rows: Record<string, unknown>[]) {
  const columns = url.searchParams.get('select')!.split(',')
  return Response.json(rows.map(row => Object.fromEntries(columns.map(column => {
    const [alias, field = alias] = column.split(':')
    return [alias, row[field]]
  }))))
}

test('the Supabase client writes a whole meal in one retryable request and reads by owner and date', async (t) => {
  setup(t)
  const records = [entryFromFood(milk, date, 'breakfast'), entryFromFood(egg, date, 'breakfast')]
  const requests: string[] = []
  let rows: Record<string, unknown>[] = []
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      requests.push(String(init?.method))
      assert.ok(url.pathname.endsWith('/planner_meal_entries'))
      if (init?.method === 'POST') {
        assert.equal(url.searchParams.has('on_conflict'), false)
        assert.doesNotMatch(new Headers(init.headers).get('prefer') ?? '', /resolution=/)
        rows = JSON.parse(String(init.body))
        assert.deepEqual(rows.map(row => row.user_id), ['owner', 'owner'])
        return new Response(null, { status: 201 })
      }
      assert.equal(url.searchParams.get('user_id'), 'eq.owner')
      assert.equal(url.searchParams.get('meal_date'), 'eq.' + date)
      return selectedRows(url, rows)
    } },
  })
  const repo = cloudMealRepository(client, 'owner')
  await repo.addEntries(records)
  assert.deepEqual(await repo.readEntries(date), records)
  assert.deepEqual(requests, ['POST', 'GET'])
})

test('a lost insert response only counts as success on a matching, complete retry', async (t) => {
  setup(t)
  const drink = entryFromFood(milk, date, 'breakfast')
  const side = entryFromFood(egg, date, 'breakfast')
  const stored = new Map<string, Record<string, unknown>[]>()
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      const table = url.pathname.split('/').at(-1)!
      const rows = stored.get(table)
      if (init?.method === 'POST') {
        if (rows) return Response.json({ code: '23505', message: 'duplicate key' }, { status: 409 })
        const body = JSON.parse(String(init.body))
        stored.set(table, Array.isArray(body) ? body : [body])
        throw new Error('Response lost after commit')
      }
      assert.equal(url.searchParams.get('user_id'), 'eq.owner')
      assert.equal(url.searchParams.has('meal_date'), false)
      const idFilter = table === 'planner_foods' ? 'eq.' + milk.id : 'in.(' + drink.id + ',' + side.id + ')'
      assert.equal(url.searchParams.get('id'), idFilter)
      return selectedRows(url, rows!)
    } },
  })
  const repo = cloudMealRepository(client, 'owner')
  await assert.rejects(repo.saveFood(milk, false), { message: /Response lost/ })
  await repo.saveFood(milk, false)
  await assert.rejects(repo.saveFood({ ...milk, calories: 300 }, false), /食物/)
  await assert.rejects(repo.addEntries([drink, side]), { message: /Response lost/ })
  const saved = stored.get('planner_meal_entries')!
  saved.reverse()
  await repo.addEntries([drink, side])
  const changed = [drink, side].map(entry => ({ ...entry, date: '2026-12-10', amount: 2 }))
  await assert.rejects(repo.addEntries(changed), new RegExp(date))
  saved.pop()
  await assert.rejects(repo.addEntries([drink, side]), MealConflictError)
  assert.equal(saved.length, 1)
})
