import { ref, shallowRef, watch, type Ref } from 'vue'
import {
  validateItemName, type PlannerCatalog,
  type CatalogAction, type CatalogChange, type CatalogImpact, type CatalogKind,
} from '../domain/catalog.ts'
import { todayInBeijing } from '../domain/planner.ts'
import type { CatalogRepository } from '../repositories/catalogRepository'

const migrationRequired = '请先在 Supabase 中运行本项目尚未执行的数据库迁移。'

function missingMigration(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error &&
    ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(String(error.code))
}

export function useCatalog(repository: Ref<CatalogRepository | null>) {
  const data = shallowRef<PlannerCatalog>({ activities: [], habits: [] })
  const loading = ref(false)
  const error = ref('')
  const mutationError = ref('')
  const busy = ref(false)
  let readRequest = 0
  let pending: { change: CatalogChange; id: string; startDate: string } | null = null

  async function refresh(showLoading = true) {
    const source = repository.value
    const request = ++readRequest
    if (!source) {
      loading.value = false
      return
    }
    if (showLoading) {
      loading.value = true
      error.value = ''
    }
    try {
      const result = await source.read()
      if (request === readRequest) {
        data.value = result
        error.value = ''
      }
    } catch (cause) {
      if (request === readRequest) {
        error.value = missingMigration(cause) ? migrationRequired : '读取配置失败，请重试。'
      }
    } finally {
      if (request === readRequest) loading.value = false
    }
  }

  watch(repository, () => {
    data.value = { activities: [], habits: [] }
    busy.value = false
    error.value = ''
    mutationError.value = ''
    pending = null
    void refresh()
  }, { immediate: true })

  async function save(change: CatalogChange) {
    const source = repository.value
    if (!source || busy.value) return
    mutationError.value = validateItemName(change.name)
    if (mutationError.value) return

    const name = change.name.trim()
    const editing = Boolean(change.id)
    const samePending = pending?.change.kind === change.kind && pending.change.name === name &&
      (change.kind === 'habit' || (pending.change.kind === 'activity' && pending.change.tone === change.tone &&
        pending.change.showDuration === change.showDuration))
    const proposal = !editing && samePending && pending
      ? pending
      : { change: { ...change, name }, id: change.id ?? crypto.randomUUID(), startDate: todayInBeijing() }
    if (!editing) pending = proposal
    busy.value = true
    try {
      if (change.kind === 'activity') {
        const activity = { id: proposal.id, name, tone: change.tone, showDuration: change.showDuration }
        await source.saveActivity(activity, editing)
        if (source !== repository.value) return
        const activities = data.value.activities
        data.value = {
          ...data.value,
          activities: editing
            ? activities.map((item) => item.id === activity.id ? { ...item, ...activity } : item)
            : [...activities.filter((item) => item.id !== activity.id), activity],
        }
      } else {
        const current = data.value.habits.find((item) => item.id === proposal.id)
        const habit = { id: proposal.id, name, startDate: current?.startDate ?? proposal.startDate }
        await source.saveHabit(habit, editing)
        if (source !== repository.value) return
        const habits = data.value.habits
        data.value = {
          ...data.value,
          habits: editing
            ? habits.map((item) => item.id === habit.id ? { ...item, ...habit } : item)
            : [...habits.filter((item) => item.id !== habit.id), habit],
        }
      }
      if (!editing) pending = null
      void refresh(false)
    } catch (cause) {
      if (source === repository.value) {
        mutationError.value = missingMigration(cause) ? migrationRequired : '保存配置失败，请重试。'
        await refresh(false)
      }
    } finally {
      if (source === repository.value) busy.value = false
    }
  }

  async function getImpact(kind: CatalogKind, id: string): Promise<CatalogImpact> {
    const source = repository.value
    if (!source) throw new Error('项目配置暂不可用。')
    try {
      const impact = await source.impact(kind, id)
      if (source !== repository.value) throw new Error()
      return impact
    } catch (cause) {
      throw new Error(missingMigration(cause) ? migrationRequired : '读取影响范围失败，请重试。')
    }
  }

  async function changeState(kind: CatalogKind, id: string, action: CatalogAction, expected?: CatalogImpact) {
    const source = repository.value
    if (!source || busy.value || loading.value || error.value) return false
    busy.value = true
    mutationError.value = ''
    try {
      await source.changeState(kind, id, action, expected)
      if (source !== repository.value) return false
      await refresh(false)
      if (source === repository.value && error.value) error.value = '操作已完成，配置列表刷新失败，请重试。'
      return source === repository.value
    } catch (cause) {
      if (source === repository.value) {
        if (missingMigration(cause)) mutationError.value = migrationRequired
        else if (cause && typeof cause === 'object' && 'message' in cause && cause.message === 'CATALOG_IMPACT_CHANGED') {
          mutationError.value = '关联记录已变化，请重新核对影响范围。'
        } else mutationError.value = '操作未能确认，请刷新后重试。'
        await refresh(false)
      }
      return false
    } finally {
      if (source === repository.value) busy.value = false
    }
  }

  return { data, loading, error, mutationError, busy, refresh, save, getImpact, changeState }
}
