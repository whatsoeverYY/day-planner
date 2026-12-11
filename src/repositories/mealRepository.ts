import type { SupabaseClient } from '@supabase/supabase-js'
import { validateEntry, validateFood, validateGoal, type Food, type MealEntry, type MealGoal } from '../domain/meals.ts'
import { todayInBeijing } from '../domain/planner.ts'
import { readLocalState, updateLocalState } from './localState.ts'

export interface MealRepository {
  readonly needsMigration?: boolean
  readFoods(): Promise<Food[]>
  readEntries(date: string): Promise<MealEntry[]>
  readGoal(date?: string): Promise<MealGoal | null>
  saveFood(food: Food, editing: boolean): Promise<void>
  deleteFood(id: string): Promise<void>
  addEntries(entries: MealEntry[]): Promise<void>
  updateEntry(entry: MealEntry): Promise<void>
  deleteEntry(id: string): Promise<void>
  setGoal(goal: MealGoal | null): Promise<void>
}

// Older local calendars stored just a calorie number. SQL clears use an all-null row.
function storedGoal(value: Partial<MealGoal> | number | null | undefined): MealGoal | null {
  if (typeof value === 'number') return { calories: value, proteinGrams: null, carbsGrams: null }
  if (value?.calories == null && value?.proteinGrams == null && value?.carbsGrams == null) return null
  return { calories: value.calories ?? null, proteinGrams: value.proteinGrams ?? null, carbsGrams: value.carbsGrams ?? null }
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
  if (food.name !== saved.name || (food.note ?? '') !== (saved.note ?? '') ||
      food.unit !== saved.unit || food.amount !== saved.amount ||
      (food.netAmount ?? null) !== (saved.netAmount ?? null) || (food.netUnit ?? null) !== (saved.netUnit ?? null) ||
      (food.proteinGrams ?? null) !== (saved.proteinGrams ?? null) ||
      (food.carbsGrams ?? null) !== (saved.carbsGrams ?? null) ||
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
        (entry.baseProteinGrams ?? null) !== (row.baseProteinGrams ?? null) ||
        (entry.baseCarbsGrams ?? null) !== (row.baseCarbsGrams ?? null) ||
        (entry.baseNetAmount ?? null) !== (row.baseNetAmount ?? null) ||
        (entry.netAmount ?? null) !== (row.netAmount ?? null) || (entry.netUnit ?? null) !== (row.netUnit ?? null) ||
        (entry.byNet ?? false) !== (row.byNet ?? false) ||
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
  async readGoal(date = todayInBeijing()) {
    const { goal, goalHistory } = readLocalState().meals
    if (!goalHistory) return storedGoal(goal)
    let effective = ''
    for (const start of Object.keys(goalHistory)) {
      if (start <= date && start > effective) effective = start
    }
    return storedGoal(goalHistory[effective])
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
      existing.netAmount = entry.netAmount
      existing.byNet = entry.byNet
      // Validate the edit against the immutable snapshot, just as the database does.
      checkEntries([existing])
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
    await updateLocalState(({ meals }) => {
      // The previous single goal applied to every date. Preserve it before the first change.
      meals.goalHistory ??= meals.goal == null ? {} : { '0001-01-01': meals.goal }
      meals.goalHistory[todayInBeijing()] = goal
      meals.goal = goal?.calories ?? null
    })
  },
}

const pageSize = 500
const basicFood = 'id,name,amount,unit,calories,meals,rating'
const measuredFood = `${basicFood},netAmount:net_amount,netUnit:net_unit`
const notedFood = `${measuredFood},note`
const fullFood = `${notedFood},proteinGrams:protein_grams,carbsGrams:carbs_grams`
const basicEntry = 'id,date:meal_date,meal,name,unit,baseAmount:base_amount,baseCalories:base_calories,amount'
const measuredEntry = `${basicEntry},baseNetAmount:base_net_amount,netAmount:net_amount,netUnit:net_unit,byNet:by_net`
const fullEntry = `${measuredEntry},baseProteinGrams:base_protein_grams,baseCarbsGrams:base_carbs_grams`
const fullGoal = 'calories,proteinGrams:protein_grams,carbsGrams:carbs_grams'

// Pages and SQL are deployed separately. Try earlier projections only for missing
// columns, never for a network or permission failure. Reload after migrating.
function compatibleColumns(versions: string[]) {
  let current = 0
  return {
    get columns() { return versions[current] },
    async read<T>(fetchRows: (columns: string) => Promise<T>): Promise<T> {
      for (let i = current; ; i++) {
        try {
          const rows = await fetchRows(versions[i])
          current = i
          return rows
        } catch (error) {
          if (!isMissingColumn(error) || i === versions.length - 1) throw error
        }
      }
    },
  }
}

function isMissingColumn(error: unknown) {
  return error && typeof error === 'object' && 'code' in error &&
    (error.code === '42703' || error.code === 'PGRST204')
}

const migrationMessage = '请先在 Supabase 中完成餐食数据库迁移，然后刷新页面。'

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
  const foodSchema = compatibleColumns([fullFood, notedFood, measuredFood, basicFood])
  const entrySchema = compatibleColumns([fullEntry, measuredEntry, basicEntry])
  const goalSchema = compatibleColumns([fullGoal, 'calories'])
  let originalGoals = false
  return {
    get needsMigration() {
      return originalGoals || goalSchema.columns !== fullGoal ||
        foodSchema.columns !== fullFood || entrySchema.columns !== fullEntry
    },
    async readFoods() {
      const foods = await foodSchema.read(columns => collectRows<Food>((cursor) => {
        const query = client.from('planner_foods')
          .select<string, Food>(columns)
          .eq('user_id', userId).order('id').limit(pageSize)
        return cursor ? query.gt('id', cursor) : query
      }))
      return foods.map(({ netAmount, netUnit, ...food }) => netUnit ? { ...food, netAmount, netUnit } : food)
    },
    async readEntries(date) {
      const entries = await entrySchema.read(columns => collectRows<MealEntry>((cursor) => {
        const query = client.from('planner_meal_entries')
          .select<string, MealEntry>(columns)
          .eq('user_id', userId).eq('meal_date', date).order('id').limit(pageSize)
        return cursor ? query.gt('id', cursor) : query
      }))
      return entries.map(({ netAmount, netUnit, baseNetAmount, byNet, ...entry }) =>
        netUnit ? { ...entry, netAmount, netUnit, baseNetAmount, byNet } : entry)
    },
    async readGoal(date = todayInBeijing()) {
      if (!originalGoals) {
        try {
          return await goalSchema.read(async columns => {
            const { data, error } = await client.from('planner_calorie_goal_history')
              .select<string, Partial<MealGoal>>(columns).eq('user_id', userId).lte('effective_date', date)
              .order('effective_date', { ascending: false }).limit(1).maybeSingle()
            if (error) throw error
            return storedGoal(data)
          })
        } catch (error) {
          if (!error || typeof error !== 'object' || !('code' in error) ||
              (error.code !== 'PGRST205' && error.code !== '42P01')) throw error
          originalGoals = true
        }
      }
      const { data, error } = await client.from('planner_calorie_goals')
        .select('calories').eq('user_id', userId).maybeSingle()
      if (error) throw error
      return storedGoal(data?.calories)
    },
    async saveFood(food, editing) {
      const normalized = normalizedFood(food)
      const { id, name, amount, unit, calories, meals, rating } = normalized
      const measured = foodSchema.columns !== basicFood
      const notes = foodSchema.columns === fullFood || foodSchema.columns === notedFood
      const nutrition = foodSchema.columns === fullFood
      if ((!measured && food.netAmount != null) || (!notes && food.note) ||
          (!nutrition && (food.proteinGrams != null || food.carbsGrams != null))) {
        throw new MealConflictError(migrationMessage)
      }
      const fields = {
        name, amount, unit, calories, meals, rating,
        ...(notes && { note: normalized.note ?? '' }),
        ...(nutrition && { protein_grams: normalized.proteinGrams ?? null, carbs_grams: normalized.carbsGrams ?? null }),
        ...(measured && { net_amount: normalized.netAmount ?? null, net_unit: normalized.netUnit ?? null }),
      }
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
      const saved = await table.select<string, Food>(foodSchema.columns).eq('user_id', userId).eq('id', id).maybeSingle()
      if (saved.error) throw saved.error
      verifyFoodRetry(normalized, saved.data)
    },
    async deleteFood(id) {
      const { error } = await client.from('planner_foods').delete().eq('user_id', userId).eq('id', id)
      if (error) throw error
    },
    async addEntries(entries) {
      checkEntries(entries)
      const measured = entries.some(entry => entry.netUnit)
      const nutrition = entries.some(entry => entry.baseProteinGrams != null || entry.baseCarbsGrams != null)
      if ((measured && entrySchema.columns === basicEntry) ||
          (nutrition && (originalGoals || goalSchema.columns !== fullGoal || entrySchema.columns !== fullEntry))) {
        throw new MealConflictError(migrationMessage)
      }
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
        ...(nutrition && {
          base_protein_grams: entry.baseProteinGrams ?? null,
          base_carbs_grams: entry.baseCarbsGrams ?? null,
        }),
        ...(measured && {
          base_net_amount: entry.baseNetAmount ?? null, net_amount: entry.netAmount ?? null,
          net_unit: entry.netUnit ?? null, by_net: entry.byNet ?? false,
        }),
      }))
      const table = client.from('planner_meal_entries')
      const { error } = await table.insert(rows)
      if (!error) return
      if (error.code !== '23505') throw error
      // Bound the length of the URL when comparing large selections.
      for (let offset = 0; offset < entries.length; offset += 100) {
        const batch = entries.slice(offset, offset + 100)
        const saved = await entrySchema.read(async columns => {
          const { data, error } = await table.select<string, MealEntry>(columns)
            .eq('user_id', userId).in('id', batch.map(row => row.id))
          if (error) throw error
          return data
        })
        verifyMealRetry(batch, saved)
      }
    },
    async updateEntry(entry) {
      checkEntries([entry])
      const { data, error } = await client.from('planner_meal_entries')
        .update({
          meal_date: entry.date, meal: entry.meal, amount: entry.amount,
          ...(entry.netUnit && { net_amount: entry.netAmount, by_net: entry.byNet ?? false }),
        })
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
      if (originalGoals || goalSchema.columns !== fullGoal) throw new MealConflictError(migrationMessage)
      // The database records each change and clear on the Beijing date of the write.
      const table = client.from('planner_calorie_goals')
      const { error } = goal === null
        ? await table.delete().eq('user_id', userId)
        : await table.upsert({
          user_id: userId, calories: goal.calories, protein_grams: goal.proteinGrams, carbs_grams: goal.carbsGrams,
        }, { onConflict: 'user_id' })
      if (error) throw error
    },
  }
}
