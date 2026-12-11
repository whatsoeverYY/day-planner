import { defaultCatalog, type PlannerCatalog } from '../domain/catalog.ts'
import type { ChallengeData } from '../domain/challenges.ts'
import type { Food, MealEntry, MealGoal } from '../domain/meals.ts'
import type { PlannerData } from '../domain/planner.ts'

export interface LocalState {
  catalog: PlannerCatalog
  planner: PlannerData
  challenges: ChallengeData
  meals: {
    foods: Food[]
    entries: MealEntry[]
    goal: number | null
    goalHistory?: Record<string, MealGoal | number | null>
  }
}

const key = 'day-planner.state.v2'
const legacy = {
  catalog: 'day-planner.catalog.v1',
  planner: 'day-planner.local.v1',
  challenges: 'day-planner.challenges.v1',
}

function readLegacy<T>(key: string, fallback: T): T {
  const value = localStorage.getItem(key)
  return value === null ? fallback : JSON.parse(value)
}

export function readLocalState(stored = localStorage.getItem(key)): LocalState {
  const state: LocalState = stored === null ? {
    catalog: readLegacy(legacy.catalog, defaultCatalog()),
    planner: readLegacy(legacy.planner, { events: [], checkins: [], dayColors: {} }),
    challenges: readLegacy(legacy.challenges, { challenges: [], checkins: [] }),
    meals: { foods: [], entries: [], goal: null },
  } : JSON.parse(stored)
  if (!Array.isArray(state?.catalog?.activities) || !Array.isArray(state.catalog.habits) ||
      !Array.isArray(state.planner?.events) || !Array.isArray(state.planner.checkins) ||
      !Array.isArray(state.challenges?.challenges) || !Array.isArray(state.challenges.checkins)) {
    throw new Error('无法读取本机的日程数据。')
  }
  // Older local calendars contain only events and check-ins.
  state.planner.dayColors ??= {}
  state.meals ??= { foods: [], entries: [], goal: null }
  if (!Array.isArray(state.meals.foods) || !Array.isArray(state.meals.entries)) {
    throw new Error('无法读取本机的餐食数据。')
  }
  for (const activity of state.catalog.activities) activity.showDuration ??= false
  return state
}

// HTTP on the local network may lack Web Locks. A read/write IndexedDB
// transaction provides the same cross-tab exclusion in those browsers.
function withDatabaseLock(write: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('day-planner.write-lock', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('lock')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('lock', 'readwrite')
      transaction.objectStore('lock').get(0).onsuccess = () => {
        try {
          write()
        } catch (error) {
          transaction.abort()
          reject(error)
        }
      }
      transaction.oncomplete = () => {
        db.close()
        resolve()
      }
      transaction.onabort = () => {
        db.close()
        reject(transaction.error)
      }
    }
  })
}

export async function updateLocalState(change: (state: LocalState) => void): Promise<void> {
  function write() {
    const stored = localStorage.getItem(key)
    const state = readLocalState(stored)
    change(state)
    // Commit all dependent changes before discarding the three legacy keys.
    localStorage.setItem(key, JSON.stringify(state))
    if (stored === null) {
      for (const previousKey of Object.values(legacy)) localStorage.removeItem(previousKey)
    }
  }
  if (navigator.locks) await navigator.locks.request(key, write)
  else await withDatabaseLock(write)
}
