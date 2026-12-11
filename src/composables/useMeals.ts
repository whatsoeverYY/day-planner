import { ref, shallowRef, watch, type Ref } from 'vue'
import type { Food, MealEntry, MealGoal } from '../domain/meals.ts'
import { MealConflictError, type MealRepository } from '../repositories/mealRepository.ts'

function mealError(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'code' in error &&
      (error.code === 'PGRST205' || error.code === '42P01' || error.code === 'PGRST204' || error.code === '42703')) {
    return '请先在 Supabase 中运行餐食功能的数据库迁移。'
  }
  return error instanceof MealConflictError ? error.message : fallback
}

export function useMeals(
  repository: Readonly<Ref<MealRepository | null>>,
  view: Readonly<Ref<string | null>>, // 'foods' for the list, a date for the day panel
  today: Readonly<Ref<string>>,
) {
  const foods = shallowRef<Food[]>([])
  const entries = shallowRef<MealEntry[]>([])
  const goal = shallowRef<MealGoal | null>(null)
  const needsMigration = ref(false)
  const loading = ref(false)
  const error = ref('')
  const busy = ref(false)
  const mutationError = ref('')
  let revision = 0

  async function refresh(showLoading = true) {
    const request = ++revision
    const source = repository.value
    const target = view.value
    if (!source || !target) return
    if (showLoading) loading.value = true
    const current = () => revision === request && repository.value === source && target === view.value
    try {
      const [dailyGoal, list, records] = await Promise.all([
        source.readGoal(target === 'foods' ? today.value : target),
        target === 'foods' ? source.readFoods() : [],
        target === 'foods' || target > today.value ? [] : source.readEntries(target),
      ])
      if (!current()) return
      needsMigration.value = Boolean(source.needsMigration)
      goal.value = dailyGoal
      foods.value = list
      entries.value = records
      error.value = ''
    } catch (cause) {
      if (current()) error.value = mealError(cause, '读取餐食失败，请重试。')
    } finally {
      if (current()) loading.value = false
    }
  }

  watch(repository, () => {
    busy.value = false
    needsMigration.value = false
  })
  watch([repository, view, today], () => {
    foods.value = []
    entries.value = []
    goal.value = null
    loading.value = false
    error.value = ''
    mutationError.value = ''
    void refresh()
  }, { immediate: true })

  async function mutate(
    write: (source: MealRepository) => Promise<void>,
    message: string,
    apply?: () => void,
  ) {
    const source = repository.value
    if (!source || busy.value) return false
    busy.value = true
    mutationError.value = ''
    try {
      await write(source)
      if (source !== repository.value) return false
      if (apply) {
        apply()
        void refresh(false)
      }
      return true
    } catch (cause) {
      if (source === repository.value) {
        mutationError.value = mealError(cause, message)
        if (cause instanceof MealConflictError) void refresh(false)
      }
      return false
    } finally {
      if (source === repository.value) busy.value = false
    }
  }

  function saveFood(food: Food, editing: boolean) {
    return mutate(source => source.saveFood(food, editing), '保存食物失败，请重试。', () => {
      foods.value = [food, ...foods.value.filter(row => row.id !== food.id)]
    })
  }

  function deleteFood(id: string) {
    return mutate(source => source.deleteFood(id), '删除食物失败，请重试。', () => {
      foods.value = foods.value.filter(row => row.id !== id)
    })
  }

  function saveEntries(items: MealEntry[], editing: boolean) {
    // New meals open their day panel, which reads the saved entries.
    if (!editing) return mutate(source => source.addEntries(items), '记录餐食失败，请重试。')
    const entry = items[0]
    return mutate(source => source.updateEntry(entry), '修改饮食记录失败，请重试。', () => {
      entries.value = entries.value.map(row => row.id === entry.id ? entry : row)
        .filter(row => row.date === view.value)
    })
  }

  function deleteEntry(id: string) {
    return mutate(source => source.deleteEntry(id), '删除饮食记录失败，请重试。', () => {
      entries.value = entries.value.filter(row => row.id !== id)
    })
  }

  function setGoal(value: MealGoal | null) {
    return mutate(source => source.setGoal(value), '保存每日目标失败，请重试。', () => {
      if (view.value === 'foods' || view.value === today.value) goal.value = value
    })
  }

  return {
    foods, entries, goal, needsMigration, loading, error, busy, mutationError,
    refresh, saveFood, deleteFood, saveEntries, deleteEntry, setGoal,
  }
}
