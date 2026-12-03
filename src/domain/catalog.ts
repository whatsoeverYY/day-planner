import { dayCount, shiftDay } from './planner.ts'

export const ACTIVITY_TONES = {
  purple: '淡紫',
  blue: '淡蓝',
  orange: '浅橙',
  pink: '淡粉',
  teal: '浅青',
  green: '浅绿',
  yellow: '浅黄',
} as const

export type ActivityTone = keyof typeof ACTIVITY_TONES
export const MAX_ITEM_NAME_LENGTH = 80

export interface ActivityDefinition {
  id: string
  name: string
  tone: ActivityTone
  showDuration: boolean
  archivedAt?: string | null
}

export interface HabitDefinition {
  id: string
  name: string
  startDate: string
  archivedAt?: string | null
  pauses?: { from: string; to: string | null }[]
}

export interface PlannerCatalog {
  activities: ActivityDefinition[]
  habits: HabitDefinition[]
}

export type CatalogChange =
  | { kind: 'activity'; id?: string; name: string; tone: ActivityTone; showDuration: boolean }
  | { kind: 'habit'; id?: string; name: string }

export type CatalogKind = CatalogChange['kind']
export type CatalogAction = 'archive' | 'restore' | 'purge'
export interface CatalogImpact {
  events: number
  futureEvents: number
  checkins: number
  challenges: number
}

export function habitEligibleOn(habit: HabitDefinition, date: string) {
  return date >= habit.startDate &&
    !habit.pauses?.some(({ from, to }) => date > from && (!to || date < to))
}

export function eligibleHabitDays(habit: HabitDefinition, start: string, end: string) {
  const first = start < habit.startDate ? habit.startDate : start
  if (first > end) return 0
  let days = dayCount(first, end)
  // The archive and restore dates were active for part of the day.
  for (const { from, to } of habit.pauses ?? []) {
    if (from >= end || (to && to <= first)) continue
    const pausedStart = from < first ? first : shiftDay(from, 1)
    const pausedEnd = !to || to > end ? end : shiftDay(to, -1)
    if (pausedStart <= pausedEnd) days -= dayCount(pausedStart, pausedEnd)
  }
  return days
}

export function defaultCatalog(): PlannerCatalog {
  return {
    activities: [
      { id: 'piano', name: '钢琴课', tone: 'purple', showDuration: false },
      { id: 'practice', name: '钢琴练习', tone: 'blue', showDuration: false },
      { id: 'strength', name: '无氧训练', tone: 'orange', showDuration: false },
    ],
    habits: [
      { id: 'steps', name: '6000 步', startDate: '0001-01-01' },
      { id: 'reading', name: '阅读', startDate: '0001-01-01' },
    ],
  }
}

export function validateItemName(name: string) {
  const length = [...name.trim()].length
  return length >= 1 && length <= MAX_ITEM_NAME_LENGTH
    ? ''
    : `名称须为 1–${MAX_ITEM_NAME_LENGTH} 个字符。`
}

export function isActivityTone(tone: string): tone is ActivityTone {
  return Object.hasOwn(ACTIVITY_TONES, tone)
}
