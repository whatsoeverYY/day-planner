import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { entryCalories, entryFromFood } from '../src/domain/meals.ts'
import { cloudMealRepository } from '../src/repositories/mealRepository.ts'

const date = '2026-12-10'
type Row = Record<string, unknown>

// Model the original meal migration and the intermediate schema with measurements
// and dated calorie targets. Reject both reads and writes of absent columns.
function oldDatabase(schema: 'original' | 'dated' | 'denied') {
  const tables: Record<string, Row> = {
    planner_foods: {
      user_id: 'owner', id: 'rice', name: '炒饭', unit: '份', amount: 1, calories: 450,
      meals: ['lunch'], rating: 'sometimes',
    },
    planner_meal_entries: {
      user_id: 'owner', id: 'entry', meal_date: date, meal: 'lunch', name: '炒饭',
      unit: '份', base_amount: 1, base_calories: 450, amount: 1,
    },
    planner_calorie_goals: { user_id: 'owner', calories: 1800 },
  }
  if (schema === 'dated') {
    Object.assign(tables.planner_foods, { net_amount: 300, net_unit: '克' })
    Object.assign(tables.planner_meal_entries, {
      base_net_amount: 300, net_amount: 350, net_unit: '克', by_net: false,
    })
    tables.planner_calorie_goal_history = { user_id: 'owner', effective_date: date, calories: 1500 }
  }
  const reads: string[] = []
  const writes: { table: string; method: string; row: Row; unsupported?: string }[] = []
  const client = createClient('https://planner.example', 'test', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input))
      const table = url.pathname.split('/').at(-1)!
      const model = tables[table]
      const method = init?.method ?? 'GET'
      if (method === 'GET') reads.push(table)
      if (schema === 'denied') return Response.json({ code: '42501', message: 'permission denied' }, { status: 403 })
      if (!model) return Response.json({ code: 'PGRST205', message: 'Table not in schema cache' }, { status: 404 })
      if (method !== 'GET') {
        const body = init?.body ? JSON.parse(String(init.body)) : {}
        const row = Array.isArray(body) ? body[0] : body
        const unsupported = Object.keys(row).find(key => !Object.hasOwn(model, key))
        writes.push({ table, method, row, unsupported })
        if (unsupported) return Response.json({
          code: 'PGRST204', message: `Could not find the '${unsupported}' column of '${table}' in the schema cache`,
        }, { status: 400 })
        if (method === 'PATCH') return Response.json([{ id: model.id }])
        return new Response(null, { status: 204 })
      }
      assert.equal(url.searchParams.get('user_id'), 'eq.owner')
      if (table === 'planner_calorie_goal_history') {
        assert.equal(url.searchParams.get('effective_date'), 'lte.' + date)
        assert.equal(url.searchParams.get('order'), 'effective_date.desc')
        assert.equal(url.searchParams.get('limit'), '1')
      }
      const selected: Row = {}
      for (const column of (url.searchParams.get('select') ?? '*').split(',')) {
        if (column === '*') {
          Object.assign(selected, model)
          continue
        }
        const [alias, field = alias] = column.split(':')
        if (!Object.hasOwn(model, field)) return Response.json({
          code: '42703', message: `column ${table}.${field} does not exist`,
        }, { status: 400 })
        selected[alias] = model[field]
      }
      return Response.json([selected])
    } },
  })
  return { repo: cloudMealRepository(client, 'owner'), reads, writes }
}

test('the original schema remains usable for ordinary meals without dropping unsupported data', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-11T10:00:00+08:00') })
  const { repo, writes } = oldDatabase('original')
  const [goal, [food]] = await Promise.all([repo.readGoal(date), repo.readFoods()])
  const [entry] = await repo.readEntries(date)
  assert.deepEqual(goal, { calories: 1800, proteinGrams: null, carbsGrams: null })
  assert.equal(food.name, '炒饭')
  assert.equal(entry.date, date)
  assert.equal(entryCalories(entry), 450)
  assert.equal(repo.needsMigration, true)

  const plain = { ...food, note: '', netAmount: null, netUnit: null, proteinGrams: null, carbsGrams: null }
  await repo.saveFood({ ...plain, id: 'second' }, false)
  await repo.saveFood({ ...plain, calories: 460 }, true)
  await repo.addEntries([entryFromFood(food, date, 'lunch')])
  await repo.updateEntry({ ...entry, amount: 2 })
  assert.deepEqual(writes.map(({ table, method, unsupported }) => [table, method, unsupported]), [
    ['planner_foods', 'POST', undefined], ['planner_foods', 'PATCH', undefined],
    ['planner_meal_entries', 'POST', undefined], ['planner_meal_entries', 'PATCH', undefined],
  ])
  assert.equal(writes[1].row.calories, 460)
  assert.equal(writes[3].row.amount, 2)

  await assert.rejects(repo.saveFood({ ...plain, note: '少油' }, true))
  await assert.rejects(repo.saveFood({ ...plain, netAmount: 300, netUnit: '克' }, true))
  await assert.rejects(repo.saveFood({ ...plain, proteinGrams: 0 }, true))
  await assert.rejects(repo.addEntries([entryFromFood({ ...food, carbsGrams: 12 }, date, 'lunch')]))
  await assert.rejects(repo.setGoal({ calories: 1600, proteinGrams: null, carbsGrams: null }))
  await assert.rejects(repo.setGoal(null))
  assert.ok(writes.slice(4).every(write => write.unsupported && write.table !== 'planner_calorie_goals'))
})

test('a partially upgraded database retains serving overrides and uses the historical calorie goal', async () => {
  const { repo, reads } = oldDatabase('dated')
  const [goal, [food]] = await Promise.all([repo.readGoal(date), repo.readFoods()])
  const [entry] = await repo.readEntries(date)
  assert.equal(repo.needsMigration, true)
  assert.deepEqual(goal, { calories: 1500, proteinGrams: null, carbsGrams: null })
  assert.ok(!reads.includes('planner_calorie_goals'))
  assert.equal(food.netAmount, 300)
  assert.equal(entry.baseNetAmount, 300)
  assert.equal(entry.netAmount, 350)
  assert.equal(entryCalories(entry), 525)
})

test('permission errors are never retried as older versions of the schema', async () => {
  const { repo, reads } = oldDatabase('denied')
  await assert.rejects(repo.readGoal(date), { code: '42501' })
  await assert.rejects(repo.readFoods(), { code: '42501' })
  await assert.rejects(repo.readEntries(date), { code: '42501' })
  assert.deepEqual(reads, ['planner_calorie_goal_history', 'planner_foods', 'planner_meal_entries'])
  assert.ok(!repo.needsMigration)
})
