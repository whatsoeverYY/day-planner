import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { defaultCatalog } from '../src/domain/catalog.ts'
import {
  entryAmountLabel, entryCalories, entryFromFood, foodAmountLabel, totalCalories,
  validateEntry, validateFood, type Food, type MealGoal,
} from '../src/domain/meals.ts'
import { cloudMealRepository, localMealRepository as meals, MealConflictError } from '../src/repositories/mealRepository.ts'
import { localRepository as planner } from '../src/repositories/plannerRepository.ts'

const date = '2026-12-11'
const milk: Food = {
  id: 'milk', name: '牛奶', unit: 'ml', amount: 250, calories: 150,
  meals: ['breakfast', 'snack'], rating: 'recommended',
}
const egg: Food = { ...milk, id: 'egg', name: '鸡蛋', unit: '个', amount: 1, calories: 75 }
const rice: Food = { ...egg, id: 'rice', name: '炒饭', unit: '份', calories: 450, netAmount: 300, netUnit: '克' }
const fullGoal: MealGoal = { calories: 1800, proteinGrams: 85.5, carbsGrams: 220.25 }

function caloriesOnly(calories: number): MealGoal {
  return { calories, proteinGrams: null, carbsGrams: null }
}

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
  await meals.setGoal(caloriesOnly(1550))
  assert.equal(await meals.readGoal('2026-12-10'), null)
  assert.deepEqual(await meals.readGoal(), caloriesOnly(1550))
  assert.deepEqual(await meals.readFoods(), [milk])
  assert.deepEqual(await meals.readEntries(date), [])
  await meals.setGoal(null)
  assert.equal(await meals.readGoal(), null)
  assert.deepEqual(await planner.read({ start: date, end: date }), calendar)
})

test('food notes can be added to older items, edited and cleared without recording a meal', async (t) => {
  setup(t)
  await meals.saveFood(milk, false)
  await meals.saveFood({ ...milk, note: '' }, false)
  const noted = { ...milk, note: '低脂牛奶\n开封后冷藏' }
  await meals.saveFood(noted, true)
  assert.deepEqual(await meals.readFoods(), [noted])
  await assert.rejects(meals.saveFood({ ...noted, note: '无糖' }, false), MealConflictError)
  await meals.saveFood({ ...milk, note: '' }, true)
  assert.equal((await meals.readFoods())[0].note, '')
  assert.deepEqual(await meals.readEntries(date), [])
})

test('optional nutrient amounts distinguish zero from unknown and can be edited independently', async (t) => {
  setup(t)
  await meals.saveFood(milk, false)
  await meals.saveFood({ ...milk, proteinGrams: null, carbsGrams: null }, false)
  const measured = { ...milk, proteinGrams: 8.25, carbsGrams: 0 }
  await meals.saveFood(measured, true)
  assert.deepEqual(await meals.readFoods(), [measured])
  await meals.saveFood(measured, false)
  await assert.rejects(meals.saveFood({ ...measured, proteinGrams: 8 }, false), MealConflictError)
  await assert.rejects(meals.saveFood({ ...measured, carbsGrams: null }, false), MealConflictError)
  for (const invalid of [-0.1, NaN, Infinity]) {
    await assert.rejects(meals.saveFood({ ...measured, proteinGrams: invalid }, true), /蛋白质/)
    await assert.rejects(meals.saveFood({ ...measured, carbsGrams: invalid }, true), /碳水/)
  }
  const cleared = { ...measured, proteinGrams: null }
  await meals.saveFood(cleared, true)
  assert.deepEqual(await meals.readFoods(), [cleared])
  assert.deepEqual(await meals.readEntries(date), [])
})

test('goals change at Beijing midnight, preserving the legacy baseline and clear dates', async (t) => {
  const storage = setup(t)
  storage.setItem('day-planner.state.v2', JSON.stringify({
    catalog: defaultCatalog(), challenges: { challenges: [], checkins: [] },
    planner: { events: [], checkins: [], dayColors: {} }, meals: { foods: [], entries: [], goal: 1500 },
  }))
  assert.deepEqual(await meals.readGoal('2026-12-10'), caloriesOnly(1500))
  await meals.setGoal(caloriesOnly(1600))
  await meals.setGoal(fullGoal)
  assert.deepEqual(await meals.readGoal('2026-12-10'), caloriesOnly(1500))
  assert.deepEqual(await meals.readGoal('2026-12-11'), fullGoal)
  assert.deepEqual(await meals.readGoal('2027-01-01'), fullGoal)

  t.mock.timers.setTime(Date.parse('2026-12-12T15:59:59Z'))
  const withoutCarbs = { ...fullGoal, carbsGrams: null }
  await meals.setGoal(withoutCarbs)
  t.mock.timers.tick(1000)
  await meals.setGoal(null)
  assert.deepEqual(await meals.readGoal('2026-12-11'), fullGoal)
  assert.deepEqual(await meals.readGoal('2026-12-12'), withoutCarbs)
  assert.equal(await meals.readGoal('2026-12-13'), null)
  assert.equal(await meals.readGoal('2026-12-14'), null)
  t.mock.timers.tick(2 * 86_400_000)
  const carbsOnly = { calories: null, proteinGrams: null, carbsGrams: 210.5 }
  await meals.setGoal(carbsOnly)
  assert.equal(await meals.readGoal('2026-12-14'), null)
  assert.deepEqual(await meals.readGoal('2026-12-15'), carbsOnly)
})

test('dated calorie-only history and cleared days survive adding nutrition targets', async (t) => {
  const storage = setup(t)
  storage.setItem('day-planner.state.v2', JSON.stringify({
    catalog: defaultCatalog(), challenges: { challenges: [], checkins: [] },
    planner: { events: [], checkins: [], dayColors: {} },
    meals: { foods: [], entries: [], goal: 1600, goalHistory: {
      '2026-12-06': 1500, '2026-12-08': null, '2026-12-10': 1600,
    } },
  }))
  assert.deepEqual(await meals.readGoal(), caloriesOnly(1600))
  await meals.setGoal(fullGoal)
  assert.equal(await meals.readGoal('2026-12-05'), null)
  assert.deepEqual(await meals.readGoal('2026-12-07'), caloriesOnly(1500))
  assert.equal(await meals.readGoal('2026-12-09'), null)
  assert.deepEqual(await meals.readGoal('2026-12-10'), caloriesOnly(1600))
  assert.deepEqual(await meals.readGoal(), fullGoal)
})

test('invalid goals cannot clear or overwrite a saved goal', async (t) => {
  setup(t)
  await meals.setGoal(fullGoal)
  await assert.rejects(meals.setGoal({ calories: null, proteinGrams: null, carbsGrams: null }))
  await assert.rejects(meals.setGoal(caloriesOnly(1500.5)))
  await assert.rejects(meals.setGoal(caloriesOnly(Number.MAX_SAFE_INTEGER + 1)))
  for (const invalid of [0, -1, Infinity, NaN]) {
    await assert.rejects(meals.setGoal({ ...fullGoal, calories: invalid }))
    await assert.rejects(meals.setGoal({ ...fullGoal, proteinGrams: invalid }))
    await assert.rejects(meals.setGoal({ ...fullGoal, carbsGrams: invalid }))
  }
  assert.deepEqual(await meals.readGoal(), fullGoal)
})

test('Supabase reads the most recent goal on or before the selected date, including clears', async (t) => {
  setup(t)
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async input => {
      const url = new URL(String(input))
      assert.ok(url.pathname.endsWith('/planner_calorie_goal_history'))
      assert.equal(url.searchParams.get('user_id'), 'eq.owner')
      assert.equal(url.searchParams.get('order'), 'effective_date.desc')
      assert.equal(url.searchParams.get('limit'), '1')
      const end = url.searchParams.get('effective_date')
      if (end === 'lte.2026-12-08') return Response.json([])
      if (end === 'lte.2026-12-09') {
        return selectedRows(url, [{ calories: 1500, protein_grams: null, carbs_grams: null }])
      }
      if (end === 'lte.2026-12-10') {
        return selectedRows(url, [{ calories: null, protein_grams: 78.5, carbs_grams: 210.25 }])
      }
      assert.equal(end, 'lte.2026-12-11')
      return selectedRows(url, [{ calories: null, protein_grams: null, carbs_grams: null }])
    } },
  })
  const repo = cloudMealRepository(client, 'owner')
  assert.equal(await repo.readGoal('2026-12-08'), null)
  assert.deepEqual(await repo.readGoal('2026-12-09'), caloriesOnly(1500))
  assert.deepEqual(await repo.readGoal('2026-12-10'), { calories: null, proteinGrams: 78.5, carbsGrams: 210.25 })
  assert.equal(await repo.readGoal(), null)
})

test('Supabase writes all targets together, sends nulls for individual clears and deletes for a full clear', async (t) => {
  setup(t)
  const writes: unknown[] = []
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      assert.ok(url.pathname.endsWith('/planner_calorie_goals'))
      if (init?.method === 'POST') {
        assert.equal(url.searchParams.get('on_conflict'), 'user_id')
        assert.match(new Headers(init.headers).get('prefer') ?? '', /resolution=merge-duplicates/)
        writes.push(JSON.parse(String(init.body)))
      } else {
        assert.equal(init?.method, 'DELETE')
        assert.equal(url.searchParams.get('user_id'), 'eq.owner')
        writes.push(null)
      }
      return new Response(null, { status: 204 })
    } },
  })
  const repo = cloudMealRepository(client, 'owner')
  await repo.setGoal(fullGoal)
  await assert.rejects(repo.setGoal({ ...fullGoal, proteinGrams: 0 }))
  await repo.setGoal({ ...fullGoal, calories: null, carbsGrams: null })
  await repo.setGoal(null)
  assert.deepEqual(writes, [
    { user_id: 'owner', calories: 1800, protein_grams: 85.5, carbs_grams: 220.25 },
    { user_id: 'owner', calories: null, protein_grams: 85.5, carbs_grams: null },
    null,
  ])
})

test('a meal is atomic, retryable and independent of later food changes', async (t) => {
  const storage = setup(t)
  const measured = { ...milk, proteinGrams: 8.25, carbsGrams: 0 }
  await meals.saveFood(measured, false)
  const drink = { ...entryFromFood(measured, date, 'breakfast'), amount: 200 }
  assert.equal(drink.baseProteinGrams, 8.25)
  assert.equal(drink.baseCarbsGrams, 0)
  const side = entryFromFood(egg, date, 'breakfast')
  await assert.rejects(meals.addEntries([drink, { ...side, date: '2026-12-12' }]))
  for (const invalid of [-1, NaN, Infinity]) {
    await assert.rejects(meals.addEntries([side, { ...drink, baseProteinGrams: invalid }]))
    await assert.rejects(meals.addEntries([side, { ...drink, baseCarbsGrams: invalid }]))
  }
  assert.deepEqual(await meals.readEntries(date), [])
  const failure = t.mock.method(storage, 'setItem', () => { throw new Error('QuotaExceededError') })
  await assert.rejects(meals.addEntries([drink, side]), /QuotaExceededError/)
  failure.mock.restore()
  assert.deepEqual(await meals.readEntries(date), [])
  await meals.addEntries([drink, side])
  await meals.addEntries([drink, side])
  await assert.rejects(meals.addEntries([{ ...drink, amount: 100 }, side]), new RegExp(date))
  await assert.rejects(meals.addEntries([{ ...drink, baseProteinGrams: 9 }, side]), MealConflictError)
  await assert.rejects(meals.addEntries([{ ...drink, baseCarbsGrams: null }, side]), MealConflictError)
  await meals.saveFood({ ...milk, calories: 200, proteinGrams: 10, carbsGrams: 5 }, true)
  await meals.deleteFood(milk.id)
  await assert.rejects(meals.saveFood(milk, true), /已删除/)
  assert.deepEqual(await meals.readEntries(date), [drink, side])
  assert.equal(totalCalories(await meals.readEntries(date)), 195)
  const moved = { ...drink, date: '2026-12-10', amount: 125, meal: 'lunch' as const }
  await meals.updateEntry({ ...moved, baseProteinGrams: 10, baseCarbsGrams: 5 })
  assert.deepEqual(await meals.readEntries(date), [side])
  assert.deepEqual(await meals.readEntries(moved.date), [moved])
  await meals.deleteEntry(side.id)
  await assert.rejects(meals.updateEntry(side), /已删除/)
  await assert.rejects(meals.addEntries([moved, { ...side, date: moved.date, meal: moved.meal }]), MealConflictError)
  assert.deepEqual(await meals.readEntries(moved.date), [moved])
  assert.deepEqual(await meals.readEntries(date), [])
})

test('legacy entries without nutrient snapshots stay unknown after a retry and a serving edit', async (t) => {
  const storage = setup(t)
  const legacy = entryFromFood(milk, date, 'breakfast')
  delete legacy.baseProteinGrams
  delete legacy.baseCarbsGrams
  storage.setItem('day-planner.state.v2', JSON.stringify({
    catalog: defaultCatalog(), challenges: { challenges: [], checkins: [] },
    planner: { events: [], checkins: [], dayColors: {} },
    meals: { foods: [{ ...milk, proteinGrams: 8, carbsGrams: 10 }], entries: [legacy], goal: null },
  }))
  await meals.addEntries([{ ...legacy, baseProteinGrams: null, baseCarbsGrams: null }])
  await meals.updateEntry({ ...legacy, amount: 200 })
  const entries = await meals.readEntries(date)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].amount, 200)
  assert.equal(entries[0].baseProteinGrams ?? null, null)
  assert.equal(entries[0].baseCarbsGrams ?? null, null)
})

test('net contents apply to each item and converted labels never round the calorie calculation', () => {
  const pair: Food = { ...egg, amount: 2, calories: 150, netAmount: 50, netUnit: '克' }
  assert.equal(foodAmountLabel(pair), '2 个（100 克）')
  const one = { ...entryFromFood(pair, date, 'breakfast'), amount: 1, netAmount: 60 }
  assert.equal(entryAmountLabel(one), '1 个（60 克）')
  assert.equal(entryCalories(one), 90)
  const weighed = { ...entryFromFood(rice, date, 'lunch'), amount: 350 / 300, byNet: true }
  assert.equal(entryAmountLabel(weighed), '350 克（约 1.17 份）')
  assert.equal(entryAmountLabel({ ...weighed, byNet: false }), '约 1.17 份（350 克）')
  assert.equal(entryCalories(weighed), 525)
  assert.ok(validateFood({ ...pair, netAmount: 0 }))
  assert.ok(validateFood({ ...pair, unit: '克' }))
  assert.ok(validateEntry({ ...one, netAmount: null }))
  assert.ok(validateEntry({ ...one, baseNetAmount: 0 }))
})

test('a serving override stays with its entry through edits, retries and catalog changes', async (t) => {
  setup(t)
  await meals.saveFood(rice, false)
  const lunch = { ...entryFromFood(rice, date, 'lunch'), netAmount: 350 }
  await meals.addEntries([lunch])
  await meals.addEntries([{ ...lunch, byNet: false }])
  await assert.rejects(meals.addEntries([{ ...lunch, netAmount: 360 }]), MealConflictError)
  await assert.rejects(meals.addEntries([{ ...lunch, byNet: true }]), MealConflictError)
  await assert.rejects(meals.saveFood({ ...rice, netAmount: 320 }, false), MealConflictError)
  assert.deepEqual(await meals.readFoods(), [rice])
  assert.equal(totalCalories(await meals.readEntries(date)), 525)

  await meals.saveFood({ ...rice, netAmount: 400 }, true)
  const edited = { ...lunch, amount: 0.5, netAmount: 320, byNet: true }
  await meals.updateEntry(edited)
  assert.deepEqual(await meals.readEntries(date), [edited])
  assert.equal(totalCalories(await meals.readEntries(date)), 240)
  assert.equal((await meals.readFoods())[0].netAmount, 400)
})

function selectedRows(url: URL, rows: Record<string, unknown>[]) {
  const columns = url.searchParams.get('select')!.split(',')
  return Response.json(rows.map(row => Object.fromEntries(columns.map(column => {
    const [alias, field = alias] = column.split(':')
    return [alias, row[field]]
  }))))
}

test('Supabase saves and clears nutrients, food notes and optional measurements', async (t) => {
  setup(t)
  const carton: Food = {
    ...milk, amount: 1, unit: '份', netAmount: 250, netUnit: 'ml', note: '早餐搭配燕麦',
    proteinGrams: 8.25, carbsGrams: 0,
  }
  let row: Record<string, unknown> = {}
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      assert.ok(url.pathname.endsWith('/planner_foods'))
      if (init?.method === 'POST') {
        row = JSON.parse(String(init.body))
        assert.equal(row.net_amount, 250)
        assert.equal(row.net_unit, 'ml')
        assert.equal(row.note, carton.note)
        assert.equal(row.protein_grams, 8.25)
        assert.equal(row.carbs_grams, 0)
        return new Response(null, { status: 201 })
      }
      if (init?.method === 'PATCH') {
        Object.assign(row, JSON.parse(String(init.body)))
        assert.equal(row.net_amount, null)
        assert.equal(row.net_unit, null)
        assert.equal(row.note, '')
        assert.equal(row.protein_grams, null)
        assert.equal(row.carbs_grams, null)
        return Response.json([{ id: carton.id }])
      }
      return selectedRows(url, [row])
    } },
  })
  const repo = cloudMealRepository(client, 'owner')
  await repo.saveFood(carton, false)
  assert.deepEqual(await repo.readFoods(), [carton])
  await repo.saveFood({ ...milk, note: '' }, true)
  assert.deepEqual(await repo.readFoods(), [{ ...milk, note: '', proteinGrams: null, carbsGrams: null }])
})

test('the Supabase client writes a mixed meal atomically and only edits the actual serving', async (t) => {
  setup(t)
  const measured = { ...rice, proteinGrams: 15.5, carbsGrams: 64.25 }
  const side = { ...entryFromFood(measured, date, 'breakfast'), netAmount: 350, byNet: false }
  const records = [entryFromFood(milk, date, 'breakfast'), side]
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
        assert.deepEqual(rows.map(row => [row.base_net_amount, row.net_amount, row.net_unit, row.by_net]),
          [[null, null, null, false], [300, 350, '克', false]])
        assert.deepEqual(rows.map(row => [row.base_protein_grams, row.base_carbs_grams]),
          [[null, null], [15.5, 64.25]])
        return new Response(null, { status: 201 })
      }
      assert.equal(url.searchParams.get('user_id'), 'eq.owner')
      if (init?.method === 'PATCH') {
        assert.equal(url.searchParams.get('id'), 'eq.' + side.id)
        const patch = JSON.parse(String(init.body))
        assert.deepEqual(patch, { meal_date: date, meal: 'breakfast', amount: 0.5, net_amount: 320, by_net: true })
        Object.assign(rows[1], patch)
        return Response.json([{ id: side.id }])
      }
      assert.equal(url.searchParams.get('meal_date'), 'eq.' + date)
      return selectedRows(url, rows)
    } },
  })
  const repo = cloudMealRepository(client, 'owner')
  await repo.addEntries(records)
  assert.deepEqual(await repo.readEntries(date), records)
  assert.deepEqual(requests, ['POST', 'GET'])
  const edited = { ...side, amount: 0.5, netAmount: 320, byNet: true }
  await repo.updateEntry(edited)
  assert.deepEqual(await repo.readEntries(date), [records[0], edited])
})

test('a lost insert response only counts as success on a matching, complete retry', async (t) => {
  setup(t)
  const drink = entryFromFood({ ...milk, proteinGrams: 8, carbsGrams: 0 }, date, 'breakfast')
  const side = entryFromFood(rice, date, 'breakfast')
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
  await assert.rejects(repo.addEntries([{ ...drink, baseProteinGrams: 7 }, side]), MealConflictError)
  await assert.rejects(repo.addEntries([{ ...drink, baseCarbsGrams: null }, side]), MealConflictError)
  await assert.rejects(repo.addEntries([drink, { ...side, netAmount: 350 }]), MealConflictError)
  const changed = [drink, side].map(entry => ({ ...entry, date: '2026-12-10', amount: 2 }))
  await assert.rejects(repo.addEntries(changed), new RegExp(date))
  saved.pop()
  await assert.rejects(repo.addEntries([drink, side]), MealConflictError)
  assert.equal(saved.length, 1)
})
