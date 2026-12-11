import assert from 'node:assert/strict'
import test from 'node:test'
import { entryFromFood, mealNutritionLabels, nutritionProgress, nutritionTotals, suggestedMeal, type Food } from '../src/domain/meals.ts'

const food: Food = {
  id: 'rice', name: '牛肉饭', amount: 2, unit: '份', netAmount: 300, netUnit: '克',
  meals: ['lunch'], rating: 'recommended', calories: 900, proteinGrams: 48, carbsGrams: 120,
}
const entry = entryFromFood(food, '2026-12-11', 'lunch')

test('logging from a meal tab prefers that meal only when every selected food supports it', () => {
  const main: Food = { ...food, meals: ['lunch', 'dinner'] }
  const side: Food = { ...food, meals: ['breakfast', 'dinner', 'lunch'] }
  assert.equal(suggestedMeal([main, side], 'dinner'), 'dinner')
  assert.equal(suggestedMeal([main, side]), 'lunch')
  assert.equal(suggestedMeal([side, food], 'dinner'), 'lunch')
  assert.equal(suggestedMeal([main, { ...side, meals: ['snack'] }], 'snack'), 'lunch')
})

test('diary labels use actual portions and flag incomplete meal totals per nutrient', () => {
  const halfServing = { ...entry, amount: 0.5, netAmount: 350 }
  const side = { ...entry, baseCalories: 0, baseProteinGrams: null, baseCarbsGrams: 0 }
  assert.deepEqual(mealNutritionLabels([halfServing]), ['262.5kcal', '14g', '35g'])
  assert.deepEqual(mealNutritionLabels([side]), ['0kcal', '—', '0g'])
  assert.deepEqual(mealNutritionLabels([halfServing, side]), ['262.5kcal', '已知 14g', '35g'])
  assert.deepEqual(mealNutritionLabels([side, { ...side, baseCarbsGrams: undefined }]),
    ['0kcal', '—', '已知 0g'])
})

test('fractional gram targets are compared with unrounded intake, including sub-centigram amounts', () => {
  const progress = nutritionProgress([{ ...entry, baseProteinGrams: 12.345, baseCarbsGrams: 0.004 }],
    { calories: null, proteinGrams: 12.345, carbsGrams: 0.004 })
  assert.deepEqual(progress.map(item => [item.key, item.consumed, item.remaining]), [
    ['calories', 900, null], ['proteinGrams', 12.345, 0], ['carbsGrams', 0.004, 0],
  ])
})

test('nutrients follow the actual serving, including a net override or direct weight input', () => {
  const expected = {
    calories: { total: 525, missing: 0 },
    proteinGrams: { total: 28, missing: 0 },
    carbsGrams: { total: 70, missing: 0 },
  }
  assert.deepEqual(nutritionTotals([{ ...entry, amount: 1, netAmount: 350 }]), expected)
  assert.deepEqual(nutritionTotals([{ ...entry, amount: 350 / 300, byNet: true }]), expected)
  const drink = entryFromFood({ ...food, amount: 250, unit: 'ml', netAmount: null, netUnit: null,
    calories: 150, proteinGrams: 8.25, carbsGrams: 12.5 }, entry.date, 'snack')
  assert.deepEqual(nutritionTotals([{ ...drink, amount: 100 }]), {
    calories: { total: 60, missing: 0 },
    proteinGrams: { total: 3.3, missing: 0 },
    carbsGrams: { total: 5, missing: 0 },
  })
})

test('nutrient totals round once and distinguish empty days, unknown values and measured zero', () => {
  const third = { ...entry, amount: 2 / 3, baseProteinGrams: 1, baseCarbsGrams: 0 }
  const unknown = { ...entry, baseProteinGrams: null, baseCarbsGrams: undefined }
  const mixed = nutritionTotals([third, third, third, unknown])
  const progress = nutritionProgress([third, unknown], { calories: 1000, proteinGrams: 40, carbsGrams: 120 })
  assert.deepEqual(progress.map(item => item.remaining), [-200, null, null])
  assert.deepEqual(mixed.proteinGrams, { total: 1, missing: 1 })
  assert.deepEqual(mixed.carbsGrams, { total: 0, missing: 1 })
  assert.deepEqual(nutritionTotals([unknown]).proteinGrams, { total: null, missing: 1 })
  assert.deepEqual(nutritionTotals([]).proteinGrams, { total: 0, missing: 0 })
  const partial = nutritionTotals([{ ...entry, baseCarbsGrams: null }])
  assert.deepEqual(partial.proteinGrams, { total: 48, missing: 0 })
  assert.deepEqual(partial.carbsGrams, { total: null, missing: 1 })
})
