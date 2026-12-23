import { validateItemName } from './catalog.ts'
import { isDateKey, todayInBeijing } from './planner.ts'

export const MEASURE_UNITS = ['克', 'ml'] as const
export const FOOD_UNITS = ['份', '个', ...MEASURE_UNITS] as const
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
const ratingOrder = Object.keys(FOOD_RATINGS)
export const NUTRITION_METRICS = [
  { key: 'calories', label: '热量', unit: 'kcal' },
  { key: 'proteinGrams', label: '蛋白质', unit: 'g' },
  { key: 'carbsGrams', label: '碳水', unit: 'g' },
] as const

export type MealGoal = Record<typeof NUTRITION_METRICS[number]['key'], number | null>

export type FoodUnit = typeof FOOD_UNITS[number]
export type MeasureUnit = typeof MEASURE_UNITS[number]
export type MealType = keyof typeof MEALS
export type FoodRating = keyof typeof FOOD_RATINGS
export type FoodSort = {
  key: typeof NUTRITION_METRICS[number]['key']
  direction: 'asc' | 'desc'
}

interface ServingMeasurement {
  // Net contents of one item, even when the reference serving has several.
  netAmount?: number | null
  netUnit?: MeasureUnit | null
}

export interface Food extends ServingMeasurement {
  id: string
  name: string
  note?: string
  amount: number
  unit: FoodUnit
  calories: number
  proteinGrams?: number | null
  carbsGrams?: number | null
  meals: MealType[]
  rating: FoodRating
}

// Keep the original serving on each entry so later edits to the list never
// change past meals or the basis for adjusting an amount.
export interface MealEntry extends ServingMeasurement {
  id: string
  date: string
  meal: MealType
  name: string
  unit: FoodUnit
  baseAmount: number
  baseCalories: number
  baseProteinGrams?: number | null
  baseCarbsGrams?: number | null
  baseNetAmount?: number | null
  // The input unit is remembered separately. Amount always uses the food's original unit.
  byNet?: boolean
  amount: number
}

export function isCountUnit(unit: FoodUnit) {
  return unit === '份' || unit === '个'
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

export function compareFoods(a: Food, b: Food, sort: FoodSort | null): number {
  if (sort) {
    const left = a[sort.key]
    const right = b[sort.key]
    if (left == null && right != null) return 1
    if (right == null && left != null) return -1
    if (left != null && right != null && left !== right) {
      return sort.direction === 'asc' ? left - right : right - left
    }
  }
  return ratingOrder.indexOf(a.rating) - ratingOrder.indexOf(b.rating) || a.name.localeCompare(b.name, 'zh-CN')
}

export function suggestedMeal(foods: Food[], preferred?: MealType): MealType {
  const shared = (meal: MealType) => foods.every(food => food.meals.includes(meal))
  if (preferred && shared(preferred)) return preferred
  return foods[0].meals.find(shared) ?? foods[0].meals[0]
}

export function entryFromFood(food: Food, date: string, meal: MealType): MealEntry {
  const entry: MealEntry = {
    id: newId(), date, meal, name: food.name, unit: food.unit,
    amount: food.amount, baseAmount: food.amount, baseCalories: food.calories,
    baseProteinGrams: food.proteinGrams ?? null, baseCarbsGrams: food.carbsGrams ?? null,
  }
  if (food.netUnit && food.netAmount != null) {
    entry.netUnit = food.netUnit
    entry.baseNetAmount = food.netAmount
    entry.netAmount = food.netAmount
    entry.byNet = false
  }
  return entry
}

// Keep full precision for calories. Round converted quantities only for display.
export function netQuantity(amount: number, perItem: number) {
  return Number((amount * perItem).toPrecision(14))
}

// A conversion such as 350 g / 300 g produces a repeating fraction. Keep
// ordinary entered counts as-is, including small decimal servings.
export function displayedCount(entry: MealEntry) {
  if (!entry.netUnit || (!entry.byNet && Number(entry.amount.toFixed(6)) === entry.amount)) return entry.amount
  return Number(entry.amount.toFixed(2)) || Number(entry.amount.toPrecision(2))
}

export function foodAmountLabel(food: Pick<Food, 'amount' | 'unit' | 'netAmount' | 'netUnit'>) {
  const label = `${food.amount} ${food.unit}`
  if (!food.netUnit || !food.netAmount) return label
  return `${label}（${netQuantity(food.amount, food.netAmount)} ${food.netUnit}）`
}

export function entryAmountLabel(entry: MealEntry) {
  if (!entry.netUnit || !entry.netAmount) return foodAmountLabel(entry)
  const net = `${netQuantity(entry.amount, entry.netAmount)} ${entry.netUnit}`
  const count = displayedCount(entry)
  const serving = `${count === entry.amount ? '' : '约 '}${count} ${entry.unit}`
  return entry.byNet ? `${net}（${serving}）` : `${serving}（${net}）`
}

function servingValue(entry: MealEntry, baseValue: number) {
  const scale = entry.baseNetAmount && entry.netAmount ? entry.netAmount / entry.baseNetAmount : 1
  return baseValue * entry.amount / entry.baseAmount * scale
}

export function entryCalories(entry: MealEntry) {
  return Math.round(servingValue(entry, entry.baseCalories) * 10) / 10
}

export function totalCalories(entries: MealEntry[]) {
  const total = entries.reduce((sum, entry) => sum + entryCalories(entry), 0)
  return Math.round(total * 10) / 10
}

// Keep the precision of the entered targets when comparing totals. Only shorten
// recurring fractions for display, after scaling and summing all servings.
export function displayGrams(value: number | null) {
  if (value === null || Number(value.toFixed(6)) === value) return value
  return Number(value.toPrecision(6))
}

function totalGrams(entries: MealEntry[], key: 'baseProteinGrams' | 'baseCarbsGrams') {
  let sum = 0
  let missing = 0
  for (const entry of entries) {
    const grams = entry[key]
    if (grams == null) missing++
    else sum += servingValue(entry, grams)
  }
  return {
    total: missing > 0 && missing === entries.length ? null : Number(sum.toPrecision(14)),
    missing,
  }
}

export function nutritionTotals(entries: MealEntry[]) {
  return {
    calories: { total: totalCalories(entries), missing: 0 },
    proteinGrams: totalGrams(entries, 'baseProteinGrams'),
    carbsGrams: totalGrams(entries, 'baseCarbsGrams'),
  }
}

export function mealNutritionLabels(entries: MealEntry[]) {
  const totals = nutritionTotals(entries)
  return NUTRITION_METRICS.map(({ key, unit }) => {
    const { total, missing } = totals[key]
    if (total === null) return '—'
    const value = key === 'calories' ? total : displayGrams(total)
    return `${missing ? '已知 ' : ''}${value}${unit}`
  })
}

export function nutritionProgress(entries: MealEntry[], goal: MealGoal | null) {
  const totals = nutritionTotals(entries)
  return NUTRITION_METRICS.map((metric) => {
    const { total, missing } = totals[metric.key]
    const target = goal?.[metric.key] ?? null
    const grams = metric.unit === 'g'
    let remaining: number | null = null
    if (target !== null && total !== null && !missing) {
      // Match the precision of totalGrams before comparing a decimal target.
      remaining = grams
        ? displayGrams(Number(target.toPrecision(14)) - total)
        : Number((target - total).toFixed(1))
    }
    const consumed = grams ? displayGrams(total) : total
    return { ...metric, total, consumed, missing, target, remaining }
  }).filter(item => item.target !== null || (entries.length > 0 && item.total !== null))
}

export function goalLabel(goal: MealGoal) {
  return NUTRITION_METRICS.filter(({ key }) => goal[key] != null)
    .map(({ key, label, unit }) => `${label} ${goal[key]} ${unit}`).join(' · ')
}

function validateServing(item: Food | MealEntry, amount: number, calories: number) {
  const { name, unit, netAmount, netUnit } = item
  const nameError = validateItemName(name)
  if (nameError) return nameError
  if (!FOOD_UNITS.includes(unit)) return '请选择有效单位。'
  if (!Number.isFinite(amount) || amount <= 0) return '份量须大于 0。'
  if (!Number.isFinite(calories) || calories < 0) return '请填写不小于 0 的热量。'
  if (netAmount != null || netUnit != null) {
    if (!isCountUnit(unit) || !netUnit || !MEASURE_UNITS.includes(netUnit)) return '请为每份或每个选择克或 ml。'
    if (netAmount == null || !Number.isFinite(netAmount) || netAmount <= 0 || !Number.isFinite(amount * netAmount)) {
      return '请填写大于 0 的有效净含量。'
    }
  }
  return ''
}

function validateNutrients(protein?: number | null, carbs?: number | null) {
  if (protein != null && (!Number.isFinite(protein) || protein < 0)) {
    return '蛋白质含量须为不小于 0 的数值。'
  }
  if (carbs != null && (!Number.isFinite(carbs) || carbs < 0)) {
    return '碳水含量须为不小于 0 的数值。'
  }
  return ''
}

export function validateFood(food: Food) {
  const error = validateServing(food, food.amount, food.calories) || validateNutrients(food.proteinGrams, food.carbsGrams)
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
  const error = validateServing(entry, entry.baseAmount, entry.baseCalories) ||
    validateNutrients(entry.baseProteinGrams, entry.baseCarbsGrams)
  if (error) return error
  if (!Number.isFinite(entry.amount) || entry.amount <= 0 || !Number.isFinite(entryCalories(entry)) ||
      !Number.isFinite(servingValue(entry, entry.baseProteinGrams ?? 0)) ||
      !Number.isFinite(servingValue(entry, entry.baseCarbsGrams ?? 0))) {
    return '请填写大于 0 的有效食用量。'
  }
  if (entry.netAmount != null) {
    if (entry.baseNetAmount == null || !Number.isFinite(entry.baseNetAmount) || entry.baseNetAmount <= 0 ||
        !Number.isFinite(entry.amount * entry.netAmount)) return '请检查该食物的净含量。'
  } else if (entry.baseNetAmount != null || entry.byNet) return '请先设置每份或每个的净含量。'
  return ''
}

export function validateGoal(goal: MealGoal | null) {
  if (goal === null) return ''
  if (NUTRITION_METRICS.every(({ key }) => goal[key] == null)) return '请至少填写一项目标。'
  for (const { key, label } of NUTRITION_METRICS) {
    const value = goal[key]
    if (value == null) continue
    if (key === 'calories' && (!Number.isSafeInteger(value) || value <= 0)) return '热量目标须为大于 0 的整数。'
    if (!Number.isFinite(value) || value <= 0) return label + '目标须大于 0。'
  }
  return ''
}
