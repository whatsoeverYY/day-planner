import { validateItemName } from './catalog.ts'
import { isDateKey, todayInBeijing } from './planner.ts'

export const FOOD_UNITS = ['份', '个', '克', 'ml'] as const
export const MEALS = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
} as const
export const FOOD_RATINGS = {
  recommended: '推荐',
  sometimes: '偶尔吃',
  avoid: '不建议',
  unrated: '未评级',
} as const

export type FoodUnit = typeof FOOD_UNITS[number]
export type MealType = keyof typeof MEALS
export type FoodRating = keyof typeof FOOD_RATINGS

export interface Food {
  id: string
  name: string
  amount: number
  unit: FoodUnit
  calories: number
  meals: MealType[]
  rating: FoodRating
}

// Keep the original serving on each entry so later edits to the list never
// change past meals or the basis for adjusting an amount.
export interface MealEntry {
  id: string
  date: string
  meal: MealType
  name: string
  unit: FoodUnit
  baseAmount: number
  baseCalories: number
  amount: number
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // Local trials over HTTP on a LAN only expose getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function entryFromFood(food: Food, date: string, meal: MealType): MealEntry {
  return {
    id: newId(), date, meal, name: food.name, unit: food.unit,
    amount: food.amount, baseAmount: food.amount, baseCalories: food.calories,
  }
}

export function entryCalories(entry: MealEntry) {
  return Math.round(entry.baseCalories * entry.amount / entry.baseAmount * 10) / 10
}

export function totalCalories(entries: MealEntry[]) {
  const total = entries.reduce((sum, entry) => sum + entryCalories(entry), 0)
  return Math.round(total * 10) / 10
}

function validateServing(name: string, unit: FoodUnit, amount: number, calories: number) {
  const nameError = validateItemName(name)
  if (nameError) return nameError
  if (!FOOD_UNITS.includes(unit)) return '请选择有效单位。'
  if (!Number.isFinite(amount) || amount <= 0) return '份量须大于 0。'
  if (!Number.isFinite(calories) || calories < 0) return '请填写不小于 0 的热量。'
  return ''
}

export function validateFood(food: Food) {
  const error = validateServing(food.name, food.unit, food.amount, food.calories)
  if (error) return error
  if (!food.meals.length || food.meals.some(meal => !Object.hasOwn(MEALS, meal))) {
    return '请至少选择一个适用餐次。'
  }
  if (!Object.hasOwn(FOOD_RATINGS, food.rating)) return '请选择有效评级。'
  return ''
}

export function validateEntry(entry: MealEntry) {
  if (!isDateKey(entry.date) || entry.date > todayInBeijing()) return '请选择今天或过去的日期。'
  if (!Object.hasOwn(MEALS, entry.meal)) return '请选择餐次。'
  const error = validateServing(entry.name, entry.unit, entry.baseAmount, entry.baseCalories)
  if (error) return error
  if (!Number.isFinite(entry.amount) || entry.amount <= 0 || !Number.isFinite(entryCalories(entry))) {
    return '请填写大于 0 的有效食用量。'
  }
  return ''
}

export function validateGoal(goal: number | null) {
  if (goal === null || (Number.isSafeInteger(goal) && goal > 0)) return ''
  return '请填写大于 0 的整数。'
}
