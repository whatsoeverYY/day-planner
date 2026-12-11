import type { SupabaseClient } from '@supabase/supabase-js'
import { validateEntry, validateFood, validateGoal, type Food, type MealEntry } from '../domain/meals.ts'
import { readLocalState, updateLocalState } from './localState.ts'

export interface MealRepository {
  readFoods(): Promise<Food[]>
  readEntries(date: string): Promise<MealEntry[]>
  readGoal(): Promise<number | null>
  saveFood(food: Food, editing: boolean): Promise<void>
  deleteFood(id: string): Promise<void>
  addEntries(entries: MealEntry[]): Promise<void>
  updateEntry(entry: MealEntry): Promise<void>
  deleteEntry(id: string): Promise<void>
  setGoal(goal: number | null): Promise<void>
}

function normalizedFood(food: Food) {
  const error = validateFood(food)
  if (error) throw new Error(error)
  return { ...food, name: food.name.trim() }
}

function checkEntries(entries: MealEntry[]) {
  if (!entries.length) throw new Error('请选择要记录的食物。')
  if (new Set(entries.map((row) => row.id)).size !== entries.length) {
    throw new Error('同一条饮食记录不能重复提交。')
  }
  for (const entry of entries) {
    const error = validateEntry(entry)
    if (error) throw new Error(error)
  }
}

const missingFood = '这条食物已删除，请刷新后重试。'
const missingEntry = '这条饮食记录已删除，请刷新后重试。'

export class MealConflictError extends Error {}

// After a lost response, the same ID only confirms success for the same draft.
function verifyFoodRetry(food: Food, saved: Food | null) {
  if (!saved) throw new MealConflictError(missingFood)
  if (food.name !== saved.name || food.unit !== saved.unit || food.amount !== saved.amount ||
      food.calories !== saved.calories || food.rating !== saved.rating ||
      food.meals.length !== saved.meals.length || food.meals.some(meal => !saved.meals.includes(meal))) {
    throw new MealConflictError('这条食物已保存，内容与本次填写不同。请关闭窗口后在清单中编辑。')
  }
}

function verifyMealRetry(entries: MealEntry[], saved: MealEntry[]) {
  const byId = new Map(saved.map(row => [row.id, row]))
  for (const entry of entries) {
    const row = byId.get(entry.id)
    if (!row) throw new MealConflictError('这餐的记录已变动，请关闭窗口后核对当日饮食。')
    if (entry.date !== row.date || entry.meal !== row.meal || entry.name !== row.name ||
        entry.amount !== row.amount || entry.unit !== row.unit || entry.baseAmount !== row.baseAmount ||
        entry.baseCalories !== row.baseCalories) {
      throw new MealConflictError(`这条记录已保存在 ${row.date}，内容与本次填写不同。请在该日的「当日饮食」中编辑。`)
    }
  }
}

export const localMealRepository: MealRepository = {
  async readFoods() {
    return readLocalState().meals.foods
  },
  async readEntries(date) {
    return readLocalState().meals.entries.filter((entry) => entry.date === date)
  },
  async readGoal() {
    return readLocalState().meals.goal
  },
  async saveFood(food, editing) {
    const normalized = normalizedFood(food)
    await updateLocalState(({ meals }) => {
      const index = meals.foods.findIndex((row) => row.id === food.id)
      if (editing) {
        if (index === -1) throw new MealConflictError(missingFood)
        meals.foods[index] = normalized
      } else if (index === -1) {
        meals.foods.push(normalized)
      } else {
        verifyFoodRetry(normalized, meals.foods[index])
      }
    })
  },
  async deleteFood(id) {
    await updateLocalState(({ meals }) => {
      meals.foods = meals.foods.filter((food) => food.id !== id)
    })
  },
  async addEntries(entries) {
    checkEntries(entries)
    await updateLocalState(({ meals }) => {
      const ids = new Set(entries.map(entry => entry.id))
      const saved = meals.entries.filter(row => ids.has(row.id))
      if (saved.length) verifyMealRetry(entries, saved)
      else meals.entries.push(...entries)
    })
  },
  async updateEntry(entry) {
    checkEntries([entry])
    await updateLocalState(({ meals }) => {
      const existing = meals.entries.find((row) => row.id === entry.id)
      if (!existing) throw new MealConflictError(missingEntry)
      existing.date = entry.date
      existing.meal = entry.meal
      existing.amount = entry.amount
    })
  },
  async deleteEntry(id) {
    await updateLocalState(({ meals }) => {
      meals.entries = meals.entries.filter((entry) => entry.id !== id)
    })
  },
  async setGoal(goal) {
    const error = validateGoal(goal)
    if (error) throw new Error(error)
    await updateLocalState(({ meals }) => { meals.goal = goal })
  },
}

const pageSize = 500
const foodColumns = 'id,name,amount,unit,calories,meals,rating'
const entryColumns = 'id,date:meal_date,meal,name,unit,baseAmount:base_amount,baseCalories:base_calories,amount'

async function collectRows<Row extends { id: string }>(
  fetchPage: (cursor?: string) => PromiseLike<{ data: Row[] | null; error: unknown }>,
) {
  const rows: Row[] = []
  while (true) {
    const { data, error } = await fetchPage(rows.at(-1)?.id)
    if (error) throw error
    if (!data?.length) return rows
    rows.push(...data)
    if (data.length < pageSize) return rows
  }
}

export function cloudMealRepository(client: SupabaseClient, userId: string): MealRepository {
  return {
    readFoods() {
      return collectRows<Food>((cursor) => {
        const query = client.from('planner_foods')
          .select(foodColumns)
          .eq('user_id', userId).order('id').limit(pageSize)
        return cursor ? query.gt('id', cursor) : query
      })
    },
    readEntries(date) {
      return collectRows<MealEntry>((cursor) => {
        const query = client.from('planner_meal_entries')
          .select(entryColumns)
          .eq('user_id', userId).eq('meal_date', date).order('id').limit(pageSize)
        return cursor ? query.gt('id', cursor) : query
      })
    },
    async readGoal() {
      const { data, error } = await client.from('planner_calorie_goals')
        .select('calories').eq('user_id', userId).maybeSingle()
      if (error) throw error
      return data?.calories ?? null
    },
    async saveFood(food, editing) {
      const normalized = normalizedFood(food)
      const { id, name, amount, unit, calories, meals, rating } = normalized
      const fields = { name, amount, unit, calories, meals, rating }
      const table = client.from('planner_foods')
      if (editing) {
        const { data, error } = await table.update(fields).eq('user_id', userId).eq('id', id).select('id').maybeSingle()
        if (error) throw error
        if (!data) throw new MealConflictError(missingFood)
        return
      }
      const { error } = await table.insert({ user_id: userId, id, ...fields })
      if (!error) return
      if (error.code !== '23505') throw error
      const saved = await table.select(foodColumns).eq('user_id', userId).eq('id', id).maybeSingle()
      if (saved.error) throw saved.error
      verifyFoodRetry(normalized, saved.data)
    },
    async deleteFood(id) {
      const { error } = await client.from('planner_foods').delete().eq('user_id', userId).eq('id', id)
      if (error) throw error
    },
    async addEntries(entries) {
      checkEntries(entries)
      // One statement commits the whole selection. A retried request keeps the same entry IDs.
      const rows = entries.map((entry) => ({
        user_id: userId,
        id: entry.id,
        meal_date: entry.date,
        meal: entry.meal,
        name: entry.name,
        unit: entry.unit,
        base_amount: entry.baseAmount,
        base_calories: entry.baseCalories,
        amount: entry.amount,
      }))
      const table = client.from('planner_meal_entries')
      const { error } = await table.insert(rows)
      if (!error) return
      if (error.code !== '23505') throw error
      // Bound the length of the URL when comparing large selections.
      for (let offset = 0; offset < entries.length; offset += 100) {
        const batch = entries.slice(offset, offset + 100)
        const saved = await table.select(entryColumns).eq('user_id', userId).in('id', batch.map(row => row.id))
        if (saved.error) throw saved.error
        verifyMealRetry(batch, saved.data)
      }
    },
    async updateEntry(entry) {
      checkEntries([entry])
      const { data, error } = await client.from('planner_meal_entries')
        .update({ meal_date: entry.date, meal: entry.meal, amount: entry.amount })
        .eq('user_id', userId).eq('id', entry.id).select('id').maybeSingle()
      if (error) throw error
      if (!data) throw new MealConflictError(missingEntry)
    },
    async deleteEntry(id) {
      const { error } = await client.from('planner_meal_entries').delete().eq('user_id', userId).eq('id', id)
      if (error) throw error
    },
    async setGoal(goal) {
      const validation = validateGoal(goal)
      if (validation) throw new Error(validation)
      const table = client.from('planner_calorie_goals')
      const { error } = goal === null
        ? await table.delete().eq('user_id', userId)
        : await table.upsert({ user_id: userId, calories: goal }, { onConflict: 'user_id' })
      if (error) throw error
    },
  }
}
