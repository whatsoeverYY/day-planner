import type { SupabaseClient } from '@supabase/supabase-js'
import { validateChallenge, type ChallengeData, type NewChallenge } from '../domain/challenges.ts'
import { isDateKey, todayInBeijing } from '../domain/planner.ts'
import { readLocalState, updateLocalState } from './localState.ts'

export interface ChallengeRepository {
  read(): Promise<ChallengeData>
  create(challenge: NewChallenge): Promise<void>
  remove(id: string): Promise<void>
  setCheckin(id: string, date: string, checked: boolean): Promise<void>
}

const pageSize = 500

function normalizedChallenge(challenge: NewChallenge) {
  const error = validateChallenge(challenge)
  if (error) throw new Error(error)
  if (!challenge.habitId) throw new Error('请选择已配置的打卡项目。')
  return { ...challenge, title: challenge.title.trim() }
}

function validateCheckinDate(date: string) {
  if (!isDateKey(date)) throw new Error('请选择有效的打卡日期。')
  if (date > todayInBeijing()) throw new Error('到当天后可以打卡。')
}

export const localChallengeRepository: ChallengeRepository = {
  async read() {
    return readLocalState().challenges
  },
  async create(challenge) {
    const normalized = normalizedChallenge(challenge)
    await updateLocalState(({ catalog, challenges }) => {
      if (!catalog.habits.some((row) => row.id === normalized.habitId && !row.archivedAt)) {
        throw new Error('找不到可用的打卡项目。')
      }
      if (!challenges.challenges.some(({ id }) => id === normalized.id)) challenges.challenges.push(normalized)
    })
  },
  async remove(id) {
    await updateLocalState(({ challenges }) => {
      challenges.challenges = challenges.challenges.filter((challenge) => challenge.id !== id)
      challenges.checkins = challenges.checkins.filter((checkin) => checkin.challengeId !== id)
    })
  },
  async setCheckin(id, date, checked) {
    validateCheckinDate(date)
    await updateLocalState(({ challenges }) => {
      const challenge = challenges.challenges.find((row) => row.id === id)
      if (challenge?.habitId) throw new Error('请在日历中更新这个项目的打卡记录。')
      if (checked) {
        if (!challenge) throw new Error('挑战已删除，请刷新后重试。')
        if (date < challenge.startDate) throw new Error('请选择挑战开始当天或之后的日期。')
      }
      challenges.checkins = challenges.checkins.filter((row) => row.challengeId !== id || row.date !== date)
      if (checked) challenges.checkins.push({ challengeId: id, date })
    })
  },
}

interface ChallengeRow {
  id: string
  title: string
  habit_id: string | null
  target_days: number
  start_date: string
}

interface CheckinRow {
  challenge_id: string
  checkin_date: string
}

async function collectRows<Row>(fetchPage: (after: Row | undefined) => PromiseLike<{
  data: Row[] | null
  error: unknown
}>) {
  const result: Row[] = []
  let cursor: Row | undefined
  while (true) {
    const { data, error } = await fetchPage(cursor)
    if (error) throw error
    if (!data?.length) return result
    result.push(...data)
    cursor = data.at(-1)
  }
}

export function cloudChallengeRepository(client: SupabaseClient, userId: string): ChallengeRepository {
  return {
    async read() {
      const [challenges, checkins] = await Promise.all([
        collectRows<ChallengeRow>((cursor) => {
          let query = client.from('planner_challenges')
            .select('id,title,habit_id,target_days,start_date')
            .eq('user_id', userId)
            .order('id')
            .limit(pageSize)
          if (cursor) query = query.gt('id', cursor.id)
          return query
        }),
        collectRows<CheckinRow>((cursor) => {
          let query = client.from('planner_challenge_checkins')
            .select('challenge_id,checkin_date')
            .eq('user_id', userId)
            .order('challenge_id')
            .order('checkin_date')
            .limit(pageSize)
          if (cursor) {
            const { challenge_id: id, checkin_date: date } = cursor
            query = query.or(`challenge_id.gt.${id},and(challenge_id.eq.${id},checkin_date.gt.${date})`)
          }
          return query
        }),
      ])
      return {
        challenges: challenges.map((row) => ({
          id: row.id,
          title: row.title,
          habitId: row.habit_id ?? undefined,
          targetDays: row.target_days,
          startDate: row.start_date,
        })),
        checkins: checkins.map((row) => ({ challengeId: row.challenge_id, date: row.checkin_date })),
      }
    },
    async create(challenge) {
      const { id, title, habitId, targetDays, startDate } = normalizedChallenge(challenge)
      const { error } = await client.from('planner_challenges').upsert({
        id, user_id: userId, title, habit_id: habitId, target_days: targetDays, start_date: startDate,
      }, { onConflict: 'id', ignoreDuplicates: true })
      if (error) throw error
    },
    async remove(id) {
      const { error } = await client.from('planner_challenges').delete().eq('user_id', userId).eq('id', id)
      if (error) throw error
    },
    async setCheckin(id, date, checked) {
      validateCheckinDate(date)
      const table = client.from('planner_challenge_checkins')
      const { error } = checked
        ? await table.upsert({ user_id: userId, challenge_id: id, checkin_date: date }, {
            onConflict: 'user_id,challenge_id,checkin_date',
            ignoreDuplicates: true,
          })
        : await table.delete().eq('user_id', userId).eq('challenge_id', id).eq('checkin_date', date)
      if (error) throw error
    },
  }
}
