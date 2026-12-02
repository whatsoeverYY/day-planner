import type { SupabaseClient } from '@supabase/supabase-js'
import {
  isDateKey,
  todayInBeijing,
  validateEvent,
  type DateRange,
  type EventDraft,
  type Habit,
  type PlannerData,
  type PlannerEvent,
  type RecordQuery,
} from '../domain/planner.ts'
import { habitEligibleOn, isActivityTone, type ActivityTone } from '../domain/catalog.ts'
import { readLocalState, updateLocalState } from './localState.ts'

export interface PlannerRepository {
  read(range: DateRange | RecordQuery): Promise<PlannerData>
  saveEvent(event: PlannerEvent, editing: boolean): Promise<void>
  deleteEvent(id: string): Promise<void>
  setCheckin(date: string, habit: Habit, checked: boolean): Promise<void>
  setDayColor(date: string, tone: ActivityTone | null): Promise<void>
}

const pageSize = 500

function inRange(date: string, range: DateRange) {
  return date >= range.start && date <= range.end
}

function validateDraft(event: EventDraft) {
  const error = validateEvent(event)
  if (error) throw new Error(error)
}

function validateCheckin(date: string) {
  if (!isDateKey(date)) throw new Error('请选择有效的打卡日期。')
  if (date > todayInBeijing()) throw new Error('到当天后可以打卡。')
}

function validateDayColor(date: string, tone: ActivityTone | null) {
  if (!isDateKey(date)) throw new Error('请选择有效日期。')
  if (tone !== null && !isActivityTone(tone)) throw new Error('请选择有效的日期颜色。')
}

export const localRepository: PlannerRepository = {
  async read(range) {
    const data = readLocalState().planner
    const query = 'kind' in range ? range : undefined
    return {
      events: data.events.filter((event) =>
        inRange(event.date, range) && (!query || (query.kind === 'activity' && event.activity === query.item)),
      ),
      checkins: data.checkins.filter((checkin) =>
        inRange(checkin.date, range) && (!query || (query.kind === 'habit' && checkin.habit === query.item)),
      ),
      dayColors: query ? {} : Object.fromEntries(
        Object.entries(data.dayColors).filter(([date]) => inRange(date, range)),
      ),
    }
  },
  async saveEvent(event, editing) {
    validateDraft(event)
    await updateLocalState(({ catalog, planner }) => {
      const existing = planner.events.find((row) => row.id === event.id)
      if (!existing && editing) throw new Error('这条活动已删除，请关闭表单后重试。')
      const activity = catalog.activities.find((row) => row.id === event.activity)
      if (!activity) throw new Error('活动类型不存在。')
      if (activity.archivedAt || catalog.activities.some((row) => row.id === existing?.activity && row.archivedAt)) {
        throw new Error('活动类型已移入回收站。')
      }
      planner.events = planner.events.filter((row) => row.id !== event.id).concat(event)
    })
  },
  async deleteEvent(id) {
    await updateLocalState(({ planner }) => {
      planner.events = planner.events.filter((event) => event.id !== id)
    })
  },
  async setCheckin(date, habit, checked) {
    validateCheckin(date)
    await updateLocalState(({ catalog, planner }) => {
      const item = catalog.habits.find((item) => item.id === habit)
      if (!item || item.archivedAt || !habitEligibleOn(item, date)) {
        throw new Error('该项目在所选日期不可打卡。')
      }
      planner.checkins = planner.checkins.filter((row) => row.date !== date || row.habit !== habit)
      if (checked) planner.checkins.push({ date, habit })
    })
  },
  async setDayColor(date, tone) {
    validateDayColor(date, tone)
    await updateLocalState(({ planner }) => {
      if (tone === null) delete planner.dayColors[date]
      else planner.dayColors[date] = tone
    })
  },
}

interface EventRow {
  id: string
  event_date: string
  activity: PlannerEvent['activity']
  note: string
  start_minute: number
  end_minute: number
  work_exception: boolean
}

interface CheckinRow {
  checkin_date: string
  habit: Habit
}

async function collectRows<Row>(fetch: (offset: number) => PromiseLike<{
  data: Row[] | null
  error: unknown
}>) {
  const result: Row[] = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await fetch(offset)
    if (error) throw error
    if (!data) return result
    result.push(...data)
    if (data.length < pageSize) return result
  }
}

export function cloudRepository(client: SupabaseClient, userId: string): PlannerRepository {
  return {
    async read(range) {
      const selection = 'kind' in range ? range : undefined
      const eventRows = !selection || selection.kind === 'activity'
        ? collectRows<EventRow>((offset) => {
            let query = client.from('planner_events')
              .select('id,event_date,activity,note,start_minute,end_minute,work_exception')
              .eq('user_id', userId)
              .gte('event_date', range.start)
              .lte('event_date', range.end)
            if (selection) query = query.eq('activity', selection.item)
            return query.order('event_date').order('id').range(offset, offset + pageSize - 1)
          })
        : []
      const checkinRows = !selection || selection.kind === 'habit'
        ? collectRows<CheckinRow>((offset) => {
            let query = client.from('planner_checkins')
              .select('checkin_date,habit')
              .eq('user_id', userId)
              .gte('checkin_date', range.start)
              .lte('checkin_date', range.end)
            if (selection) query = query.eq('habit', selection.item)
            return query.order('checkin_date').order('habit').range(offset, offset + pageSize - 1)
          })
        : []
      const colorRows = selection ? [] : collectRows<{ day_date: string; tone: ActivityTone }>((offset) =>
        client.from('planner_day_colors').select('day_date,tone')
          .eq('user_id', userId).gte('day_date', range.start).lte('day_date', range.end)
          .order('day_date').range(offset, offset + pageSize - 1),
      )
      const [events, checkins, colors] = await Promise.all([eventRows, checkinRows, colorRows])
      return {
        events: events.map((row) => ({
          id: row.id,
          date: row.event_date,
          activity: row.activity,
          note: row.note,
          start: row.start_minute,
          end: row.end_minute,
          workException: row.work_exception,
        })),
        checkins: checkins.map((row) => ({ date: row.checkin_date, habit: row.habit })),
        dayColors: Object.fromEntries(colors.map((row) => [row.day_date, row.tone])),
      }
    },
    async saveEvent(event, editing) {
      validateDraft(event)
      const fields = {
        event_date: event.date,
        activity: event.activity,
        note: event.note ?? '',
        start_minute: event.start,
        end_minute: event.end,
        work_exception: event.workException,
      }
      if (!editing) {
        const { error } = await client.from('planner_events')
          .insert({ id: event.id, user_id: userId, ...fields })
        if (!error) return
        // A connection can drop after an insert reaches the database.
        if (error.code !== '23505') throw error
      }
      const { data, error } = await client.from('planner_events')
        .update(fields)
        .eq('user_id', userId)
        .eq('id', event.id)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('这条活动已删除，请关闭表单后重试。')
    },
    async deleteEvent(id) {
      const { error } = await client.from('planner_events').delete().eq('user_id', userId).eq('id', id)
      if (error) throw error
    },
    async setCheckin(date, habit, checked) {
      if (checked) validateCheckin(date)
      const table = client.from('planner_checkins')
      const { error } = checked
        ? await table.upsert({ user_id: userId, checkin_date: date, habit }, {
            onConflict: 'user_id,checkin_date,habit',
            ignoreDuplicates: true,
          })
        : await table.delete().eq('user_id', userId).eq('checkin_date', date).eq('habit', habit)
      if (error) throw error
    },
    async setDayColor(date, tone) {
      validateDayColor(date, tone)
      const table = client.from('planner_day_colors')
      const { error } = tone === null
        ? await table.delete().eq('user_id', userId).eq('day_date', date)
        : await table.upsert({ user_id: userId, day_date: date, tone }, { onConflict: 'user_id,day_date' })
      if (error) throw error
    },
  }
}
