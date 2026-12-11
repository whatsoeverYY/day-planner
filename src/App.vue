<script setup lang="ts">
import { CalendarDays, Clock3, Plus } from '@lucide/vue'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import CalendarView from './components/CalendarView.vue'
import CatalogView from './components/CatalogView.vue'
import ChallengesView from './components/ChallengesView.vue'
import DailyMeals from './components/DailyMeals.vue'
import EventEditor from './components/EventEditor.vue'
import MealEntryEditor from './components/MealEntryEditor.vue'
import MealGoalDialog from './components/MealGoalDialog.vue'
import MealsView from './components/MealsView.vue'
import RecordsView from './components/RecordsView.vue'
import { useCatalog } from './composables/useCatalog'
import { useChallenges } from './composables/useChallenges'
import { useMeals } from './composables/useMeals'
import { usePlanner } from './composables/usePlanner'
import { usePlannerAuth } from './composables/usePlannerAuth'
import { entryFromFood, suggestedMeal, totalCalories, type Food, type MealEntry, type MealGoal, type MealType } from './domain/meals'
import { cloudCatalogRepository, localCatalogRepository } from './repositories/catalogRepository'
import { cloudChallengeRepository, localChallengeRepository } from './repositories/challengeRepository'
import { cloudMealRepository, localMealRepository } from './repositories/mealRepository'
import { cloudRepository, localRepository } from './repositories/plannerRepository'

const { localMode, client, access, session, userId, authError, authBusy, verifyAccess, signIn, signOut } = usePlannerAuth()
const repositories = computed(() => {
  if (access.value !== 'owner') return null
  if (localMode) {
    return {
      planner: localRepository, catalog: localCatalogRepository,
      challenges: localChallengeRepository, meals: localMealRepository,
    }
  }
  const id = userId.value
  if (!client || !id) return null
  return {
    planner: cloudRepository(client, id),
    catalog: cloudCatalogRepository(client, id),
    challenges: cloudChallengeRepository(client, id),
    meals: cloudMealRepository(client, id),
  }
})
const catalog = useCatalog(computed(() => repositories.value?.catalog ?? null))
const {
  today, selected, mode, calendarVisible, recordQuery, setMonthWindow, isDateReady,
  data, loading, readError, writeError, calendarReady, pendingHabits, shownCheckins, checkinRevision,
  shownDayColors, dayColorPending, changeDayColor,
  editor, editorEvents, editorError, saving,
  refresh, updateToday, selectDay, openDay, navigate,
  openEditor, planSelection, closeEditor, loadEditorDate, changeEvent, changeCheckin,
} = usePlanner(computed(() => repositories.value?.planner ?? null), catalog.data)
const challengesVisible = computed(() => mode.value === 'challenges')
const challenges = useChallenges(repositories, challengesVisible, today, checkinRevision)
const mealView = computed(() => {
  if (mode.value === 'meals') return 'foods'
  return calendarVisible.value ? selected.value : null
})
const meals = useMeals(computed(() => repositories.value?.meals ?? null), mealView, today)
const showMeals = ref(false)
const activeMeal = ref<MealType | null>(null)
const mealSummary = computed(() => {
  if (selected.value > today.value) return ''
  if (meals.loading.value) return '读取中…'
  if (meals.error.value) return '读取失败'
  const entries = meals.entries.value
  return entries.length ? `${totalCalories(entries)} kcal` : '未记录'
})
const recordingFrom = ref<{ date: string; mode: 'day' | 'week' | 'month'; meal: MealType } | null>(null)
const mealDialog = shallowRef<{ kind: 'goal' } | { kind: 'new' | 'edit'; entries: MealEntry[] } | null>(null)

function chooseFoods(meal: MealType) {
  if (mode.value !== 'day' && mode.value !== 'week' && mode.value !== 'month') return
  recordingFrom.value = { date: selected.value, mode: mode.value, meal }
  mode.value = 'meals'
}

function startMeal(foods: Food[], filter: MealType | null) {
  const date = recordingFrom.value?.date ?? today.value
  const meal = filter ?? suggestedMeal(foods, recordingFrom.value?.meal)
  meals.mutationError.value = ''
  mealDialog.value = { kind: 'new', entries: foods.map(food => entryFromFood(food, date, meal)) }
}

function editMeal(entry: MealEntry) {
  meals.mutationError.value = ''
  mealDialog.value = { kind: 'edit', entries: [entry] }
}

function editGoal() {
  meals.mutationError.value = ''
  mealDialog.value = { kind: 'goal' }
}

async function saveMeal(entries: MealEntry[]) {
  const editing = mealDialog.value?.kind === 'edit'
  if (!await meals.saveEntries(entries, editing)) return
  mealDialog.value = null
  const date = entries[0].date
  const origin = editing ? mode.value : recordingFrom.value?.mode
  // The compact week has no detail panel. Open the full day if the screen narrowed while logging.
  selectDay(date)
  mode.value = origin === 'month' || (origin === 'week' && !window.matchMedia('(max-width: 560px)').matches)
    ? origin : 'day'
  activeMeal.value = entries[0].meal
  showMeals.value = true
}

async function removeMeal(id: string) {
  if (await meals.deleteEntry(id)) mealDialog.value = null
}

async function saveGoal(goal: MealGoal | null) {
  updateToday()
  if (await meals.setGoal(goal)) mealDialog.value = null
}

watch(showMeals, visible => {
  if (!visible) activeMeal.value = null
}, { flush: 'sync' })
watch(mode, (value, previous) => {
  if (value !== 'meals') recordingFrom.value = null
  if (previous === 'day' || (value !== 'week' && value !== 'month')) showMeals.value = false
}, { flush: 'sync' })
watch(repositories, () => {
  mealDialog.value = null
  recordingFrom.value = null
  showMeals.value = false
}, { flush: 'sync' })

watch(userId, closeEditor, { flush: 'sync' })

const modes = [
  { value: 'day', label: '当天' },
  { value: 'week', label: '周历' },
  { value: 'month', label: '月历' },
  { value: 'records', label: '单项记录' },
  { value: 'challenges', label: '挑战' },
  { value: 'meals', label: '餐食清单' },
  { value: 'catalog', label: '配置' },
] as const

let timer: number | undefined
let lastRefresh = 0

function onReturn() {
  if (document.visibilityState === 'hidden') return
  updateToday()
  if (Date.now() - lastRefresh < 500) return
  lastRefresh = Date.now()
  void catalog.refresh(false)
  if (mealView.value) void meals.refresh(false)
  if (challengesVisible.value) void challenges.refresh(false)
  else void refresh(false)
}

onMounted(() => {
  window.addEventListener('focus', onReturn)
  window.addEventListener('storage', onReturn)
  document.addEventListener('visibilitychange', onReturn)
  timer = window.setInterval(updateToday, 30_000)
})

onUnmounted(() => {
  window.removeEventListener('focus', onReturn)
  window.removeEventListener('storage', onReturn)
  document.removeEventListener('visibilitychange', onReturn)
  window.clearInterval(timer)
})
</script>

<template>
  <main class="planner-window" :data-mode="mode">
    <header class="planner-header">
      <div class="brand">
        <span class="brand-icon"><CalendarDays aria-hidden="true" /></span>
        <div>
          <span class="brand-caption">个人计划</span>
          <h1>我的日程</h1>
        </div>
      </div>
      <div class="header-actions">
        <span v-if="localMode" class="local-label">仅本机</span>
        <button v-if="session" class="planner-button signout-button" type="button" :disabled="authBusy" @click="signOut">
          退出
        </button>
        <button v-if="access === 'owner' && calendarVisible" class="planner-button primary" type="button" @click="openEditor()">
          <Plus aria-hidden="true" />新增活动
        </button>
      </div>
    </header>

    <template v-if="access === 'owner'">
      <nav class="planner-modes" aria-label="日程与记录视图">
        <button v-for="view in modes" :key="view.value" class="planner-button" type="button"
          :aria-pressed="view.value === mode" @click="mode = view.value">
          {{ view.label }}
        </button>
      </nav>
      <div v-if="readError && calendarVisible" class="planner-message" role="alert">
        {{ readError }} <button class="planner-button" type="button" @click="refresh()">重试</button>
      </div>
      <div v-if="catalog.error.value && calendarVisible" class="planner-message" role="alert">
        {{ catalog.error.value }} <button class="planner-button" type="button" @click="catalog.refresh()">重新读取配置</button>
      </div>
      <p v-if="writeError || authError" class="planner-message" role="alert">{{ writeError || authError }}</p>
      <p v-if="loading && calendarVisible && mode !== 'month'" class="loading-message" role="status">正在读取日程…</p>
      <RecordsView v-if="mode === 'records'" :query="recordQuery" :today="today" :events="data.events"
        :checkins="shownCheckins" :loading="loading || catalog.loading.value" :error="catalog.error.value || readError"
        :activities="catalog.data.value.activities" :habits="catalog.data.value.habits"
        @update="recordQuery = $event" @retry="catalog.error.value ? catalog.refresh() : refresh()" />
      <ChallengesView v-else-if="mode === 'challenges'" :data="challenges.data.value" :today="today"
        :loading="challenges.loading.value" :error="challenges.error.value"
        :mutation-error="challenges.mutationError.value" :busy="challenges.busy.value"
        :habits="catalog.data.value.habits" :catalog-loading="catalog.loading.value" :catalog-error="catalog.error.value"
        @create="challenges.create" @remove="challenges.remove" @check="challenges.check"
        @retry="challenges.refresh()" @retry-catalog="catalog.refresh()" />
      <MealsView v-else-if="mode === 'meals'" :foods="meals.foods.value" :goal="meals.goal.value"
        :needs-migration="meals.needsMigration.value"
        :loading="meals.loading.value" :error="meals.error.value" :busy="meals.busy.value"
        :mutation-error="meals.mutationError.value" :save-food="meals.saveFood" :delete-food="meals.deleteFood"
        @record="startMeal" @goal="editGoal" @retry="meals.refresh()" />
      <CatalogView v-else-if="mode === 'catalog'" :catalog="catalog.data.value"
        :loading="catalog.loading.value" :error="catalog.error.value" :busy="catalog.busy.value"
        :get-impact="catalog.getImpact" :change-state="catalog.changeState"
        :mutation-error="catalog.mutationError.value" @save="catalog.save" @retry="catalog.refresh()" />
      <CalendarView v-else v-slot="{ compact }" :mode="mode" :selected="selected" :today="today" :loading="loading"
        v-model:show-meals="showMeals" :meal-summary="mealSummary"
        :is-date-ready="isDateReady" @month-window="setMonthWindow"
        :events="data.events" :checkins="shownCheckins" :calendar-ready="calendarReady" :pending-habits="pendingHabits"
        :day-colors="shownDayColors" :day-color-pending="dayColorPending" @mark="changeDayColor"
        :activities="catalog.data.value.activities" :habits="catalog.data.value.habits"
        @select="selectDay" @open-day="openDay" @navigate="navigate" @today="selectDay(today)"
        @edit="openEditor" @plan="planSelection" @check="changeCheckin">
        <DailyMeals v-model:active-meal="activeMeal" :date="selected" :today="today" :entries="meals.entries.value" :goal="meals.goal.value"
          :compact="compact" :day-view="mode === 'day'" @open="showMeals = true" @back="showMeals = false"
          :needs-migration="meals.needsMigration.value"
          :loading="meals.loading.value" :error="meals.error.value" :busy="meals.busy.value"
          @edit="editMeal" @add="chooseFoods" @goal="editGoal" @retry="meals.refresh()" />
      </CalendarView>
    </template>
    <section v-else class="access-panel" aria-labelledby="access-title">
      <template v-if="access === 'checking'">
        <h2 id="access-title">正在验证登录</h2>
        <p role="status">正在确认你的日程访问权限…</p>
      </template>
      <template v-else-if="access === 'login'">
        <h2 id="access-title">登录我的日程</h2>
        <p>用同一个 GitHub 账号在手机和电脑上查看日程与打卡。</p>
        <button class="planner-button primary" type="button" :disabled="authBusy" @click="signIn">
          {{ authBusy ? '正在打开登录…' : '使用 GitHub 登录' }}
        </button>
      </template>
      <template v-else-if="access === 'denied'">
        <h2 id="access-title">当前账号尚未开通</h2>
        <p>首次设置时，请按项目说明在 Supabase 中开通当前账号。</p>
        <button class="planner-button" type="button" @click="verifyAccess">重新验证</button>
      </template>
      <template v-else-if="access === 'error'">
        <h2 id="access-title">验证失败</h2>
        <button class="planner-button" type="button" @click="verifyAccess">重试</button>
      </template>
      <template v-else>
        <h2 id="access-title">需要配置 Supabase</h2>
        <p>请检查项目 URL 与 Publishable Key，并重新启动或部署应用。</p>
      </template>
      <p v-if="authError" class="access-error" role="alert">{{ authError }}</p>
    </section>
    <footer class="planner-footer"><Clock3 aria-hidden="true" />北京时间 · UTC+8</footer>
  </main>

  <EventEditor v-if="editor" :date="selected" :event="editor.event" :selection="editor.selection" :events="editorEvents ?? data.events"
    :activities="catalog.data.value.activities" :saving="saving" :error="editorError" @close="closeEditor" @save="changeEvent"
    @remove="changeEvent(null)" @date-change="loadEditorDate" />
  <MealGoalDialog v-if="mealDialog?.kind === 'goal'" :goal="meals.goal.value" :today="today" :busy="meals.busy.value"
    :error="meals.mutationError.value" @close="mealDialog = null" @save="saveGoal" />
  <MealEntryEditor v-else-if="mealDialog" :entries="mealDialog.entries" :editing="mealDialog.kind === 'edit'"
    :today="today" :busy="meals.busy.value" :error="meals.mutationError.value"
    @close="mealDialog = null" @save="saveMeal" @remove="removeMeal" />
</template>
