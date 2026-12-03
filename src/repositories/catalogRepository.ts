import type { SupabaseClient } from '@supabase/supabase-js'
import {
  defaultCatalog,
  isActivityTone,
  validateItemName,
  type ActivityDefinition,
  type ActivityTone,
  type CatalogAction,
  type CatalogImpact,
  type CatalogKind,
  type HabitDefinition,
  type PlannerCatalog,
} from '../domain/catalog.ts'
import { todayInBeijing, type PlannerEvent } from '../domain/planner.ts'
import { cloudCatalogLifecycle } from './cloudCatalogLifecycle.ts'
import { readLocalState, updateLocalState, type LocalState } from './localState.ts'

export interface CatalogRepository {
  read(): Promise<PlannerCatalog>
  saveActivity(definition: ActivityDefinition, editing: boolean): Promise<void>
  saveHabit(definition: HabitDefinition, editing: boolean): Promise<void>
  impact(kind: CatalogKind, id: string): Promise<CatalogImpact>
  changeState(kind: CatalogKind, id: string, action: CatalogAction, expected?: CatalogImpact): Promise<void>
}

function validatedName(name: string) {
  const error = validateItemName(name)
  if (error) throw new Error(error)
  return name.trim()
}

function validatedTone(tone: ActivityTone) {
  if (!isActivityTone(tone)) throw new Error('请选择活动颜色。')
  return tone
}

function saveLocalItem<Item extends { id: string; archivedAt?: string | null }>(
  items: Item[],
  definition: Item,
  editing: boolean,
  applyEdit: (previous: Item) => Item,
) {
  const index = items.findIndex(({ id }) => id === definition.id)
  if (editing) {
    if (index === -1) throw new Error('找不到这个项目，请刷新后重试。')
    if (items[index].archivedAt) throw new Error('项目已移入回收站。')
    items[index] = applyEdit(items[index])
  } else if (index === -1) {
    items.push(definition)
  }
}

function startsAfter(event: PlannerEvent, now: Date) {
  const midnight = Date.parse(event.date + 'T00:00:00+08:00')
  return midnight + event.start * 60_000 > now.getTime()
}

function localImpact(state: LocalState, kind: CatalogKind, id: string, now: Date): CatalogImpact {
  if (kind === 'activity') {
    const events = state.planner.events.filter((event) => event.activity === id)
    return {
      events: events.length,
      futureEvents: events.filter((event) => startsAfter(event, now)).length,
      checkins: 0,
      challenges: 0,
    }
  }
  return {
    events: 0, futureEvents: 0,
    checkins: state.planner.checkins.filter((row) => row.habit === id).length,
    challenges: state.challenges.challenges.filter((row) => row.habitId === id).length,
  }
}

function purgeHabit(state: LocalState, id: string) {
  const linked = new Set(state.challenges.challenges.filter((row) => row.habitId === id).map((row) => row.id))
  state.challenges.checkins = state.challenges.checkins.filter((row) => !linked.has(row.challengeId))
  state.challenges.challenges = state.challenges.challenges.filter((row) => row.habitId !== id)
  state.planner.checkins = state.planner.checkins.filter((row) => row.habit !== id)
  state.catalog.habits = state.catalog.habits.filter((row) => row.id !== id)
}

export const localCatalogRepository: CatalogRepository = {
  async read() {
    return readLocalState().catalog
  },
  async saveActivity({ id, name, tone, showDuration }, editing) {
    const activity = { id, name: validatedName(name), tone: validatedTone(tone), showDuration }
    await updateLocalState(({ catalog }) => {
      saveLocalItem(catalog.activities, activity, editing, (item) => ({ ...item, ...activity }))
    })
  },
  async saveHabit(definition, editing) {
    const name = validatedName(definition.name)
    const habit = { id: definition.id, name, startDate: todayInBeijing() }
    await updateLocalState(({ catalog }) => {
      saveLocalItem(catalog.habits, habit, editing, (item) => ({ ...item, name }))
    })
  },
  async impact(kind, id) {
    const state = readLocalState()
    const items = kind === 'activity' ? state.catalog.activities : state.catalog.habits
    if (!items.some((item) => item.id === id)) throw new Error('找不到这个项目，请刷新后重试。')
    return localImpact(state, kind, id, new Date())
  },
  async changeState(kind, id, action, expected) {
    await updateLocalState((state) => {
      const { catalog, planner } = state
      const items = kind === 'activity' ? catalog.activities : catalog.habits
      const item = items.find((item) => item.id === id)
      if (!item) {
        if (action === 'purge') return
        throw new Error('找不到这个项目，请刷新后重试。')
      }
      const now = new Date()
      if ((action === 'archive' && item.archivedAt) || (action === 'restore' && !item.archivedAt)) return
      if (action !== 'restore') {
        const impact = localImpact(state, kind, id, now)
        if (!expected || impact.futureEvents !== expected.futureEvents || impact.events !== expected.events ||
            impact.checkins !== expected.checkins || impact.challenges !== expected.challenges) {
          throw new Error('CATALOG_IMPACT_CHANGED')
        }
      }
      if (action === 'purge') {
        if (kind === 'activity') {
          catalog.activities = catalog.activities.filter((row) => row.id !== id)
          planner.events = planner.events.filter((event) => event.activity !== id)
        } else {
          purgeHabit(state, id)
        }
        return
      }
      item.archivedAt = action === 'archive' ? now.toISOString() : null
      if ('startDate' in item) {
        const date = todayInBeijing(now)
        if (action === 'archive') {
          item.pauses ??= []
          item.pauses.push({ from: date, to: null })
        } else {
          const pause = item.pauses?.at(-1)
          if (pause && !pause.to) pause.to = date
        }
      } else if (action === 'archive') {
        planner.events = planner.events.filter((event) => event.activity !== id || !startsAfter(event, now))
      }
    })
  },
}

interface CatalogRow {
  id: string
  name: string
  created_at: string
  archived_at: string | null
}

interface ActivityRow extends CatalogRow {
  tone: ActivityTone
  show_duration: boolean
}

interface HabitRow extends CatalogRow {
  start_date: string
  pauses: HabitDefinition['pauses']
}

async function collectRows<Row extends CatalogRow>(
  fetchPage: (after: string | undefined) => PromiseLike<{ data: Row[] | null; error: unknown }>,
  defaults: { id: string }[],
) {
  const result: Row[] = []
  let cursor: string | undefined
  while (true) {
    const { data, error } = await fetchPage(cursor)
    if (error) throw error
    if (!data?.length) break
    result.push(...data)
    cursor = data.at(-1)?.id
  }
  const defaultOrder = new Map(defaults.map(({ id }, index) => [id, index]))
  return result.sort((a, b) =>
    (defaultOrder.get(a.id) ?? defaults.length) - (defaultOrder.get(b.id) ?? defaults.length)
    || a.created_at.localeCompare(b.created_at)
    || a.id.localeCompare(b.id),
  )
}

export function cloudCatalogRepository(client: SupabaseClient, userId: string): CatalogRepository {
  return {
    ...cloudCatalogLifecycle(client),
    async read() {
      const defaults = defaultCatalog()
      const [activities, habits] = await Promise.all([
        collectRows<ActivityRow>((cursor) => {
          let query = client.from('planner_activity_types')
            .select('id,name,tone,show_duration,created_at,archived_at')
            .eq('user_id', userId)
            .order('id')
            .limit(500)
          if (cursor) query = query.gt('id', cursor)
          return query
        }, defaults.activities),
        collectRows<HabitRow>((cursor) => {
          let query = client.from('planner_habit_types')
            .select('id,name,start_date,created_at,archived_at,pauses')
            .eq('user_id', userId)
            .order('id')
            .limit(500)
          if (cursor) query = query.gt('id', cursor)
          return query
        }, defaults.habits),
      ])
      return {
        activities: activities.map(({ id, name, tone, show_duration, archived_at }) => ({
          id, name, tone, showDuration: show_duration, archivedAt: archived_at,
        })),
        habits: habits.map(({ id, name, start_date, archived_at, pauses }) => ({
          id, name, startDate: start_date, archivedAt: archived_at, pauses,
        })),
      }
    },
    async saveActivity({ id, name, tone, showDuration }, editing) {
      const details = { name: validatedName(name), tone: validatedTone(tone), show_duration: showDuration }
      const table = client.from('planner_activity_types')
      const { error, data } = editing
        ? await table.update(details).eq('user_id', userId).eq('id', id).is('archived_at', null).select('id').maybeSingle()
        : await table.upsert({ user_id: userId, id, ...details }, { onConflict: 'user_id,id', ignoreDuplicates: true })
      if (error) throw error
      if (editing && !data) throw new Error('找不到这个活动，请刷新后重试。')
    },
    async saveHabit({ id, name }, editing) {
      const details = { name: validatedName(name) }
      const table = client.from('planner_habit_types')
      const { error, data } = editing
        ? await table.update(details).eq('user_id', userId).eq('id', id).is('archived_at', null).select('id').maybeSingle()
        : await table.upsert({ user_id: userId, id, ...details }, { onConflict: 'user_id,id', ignoreDuplicates: true })
      if (error) throw error
      if (editing && !data) throw new Error('找不到这个打卡项目，请刷新后重试。')
    },
  }
}
