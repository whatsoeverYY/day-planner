<script setup lang="ts">
import { ArrowDown, ArrowUp, ChevronsUpDown, Pencil, Plus, Search, Target, Trash2, Utensils } from '@lucide/vue'
import { computed, ref } from 'vue'
import {
  FOOD_RATINGS, MEALS, NUTRITION_METRICS, compareFoods, foodAmountLabel, goalLabel, newId,
  type Food, type FoodRating, type FoodSort, type MealGoal, type MealType,
} from '../domain/meals'
import FoodEditor from './FoodEditor.vue'
import FoodSortMenu from './FoodSortMenu.vue'

const props = defineProps<{
  foods: Food[]
  goal: MealGoal | null
  needsMigration: boolean
  loading: boolean
  error: string
  busy: boolean
  mutationError: string
  saveFood: (food: Food, editing: boolean) => Promise<boolean>
  deleteFood: (id: string) => Promise<boolean>
}>()
const emit = defineEmits<{
  record: [foods: Food[], meal: MealType | null]
  goal: []
  retry: []
}>()

const query = ref('')
const meal = ref<MealType | null>(null)
const rating = ref<FoodRating | ''>('')
const sort = ref<FoodSort | null>(null)
const editor = ref<{ action: 'create' | 'edit' | 'delete'; food: Food } | null>(null)
const selected = ref(new Set<string>())
const selectedFoods = computed(() => props.foods.filter((food) => selected.value.has(food.id)))
const unavailable = computed(() => props.busy || props.loading || Boolean(props.error))
const visibleFoods = computed(() => {
  const search = query.value.trim().toLowerCase()
  return props.foods.filter((food) =>
    (!meal.value || food.meals.includes(meal.value)) &&
    (!rating.value || food.rating === rating.value) &&
    food.name.toLowerCase().includes(search),
  ).sort((a, b) => compareFoods(a, b, sort.value))
})

function nextSort(key: FoodSort['key']): FoodSort | null {
  if (sort.value?.key !== key) return { key, direction: 'desc' }
  if (sort.value.direction === 'desc') return { key, direction: 'asc' }
  return null
}

function sortHint(key: FoodSort['key']) {
  const next = nextSort(key)
  if (!next) return '点击恢复默认排序'
  return next.direction === 'desc' ? '点击从高到低排序' : '点击从低到高排序'
}

function resetFilters() {
  meal.value = null
  rating.value = ''
  query.value = ''
}

function addFood() {
  editor.value = {
    action: 'create',
    food: {
      id: newId(), name: '', amount: 1, unit: '份', calories: 0,
      meals: meal.value ? [meal.value] : [], rating: 'unrated',
    },
  }
}

function finishEdit(food: Food) {
  if (editor.value?.action === 'delete') selected.value.delete(food.id)
  else if (!visibleFoods.value.some((item) => item.id === food.id)) resetFilters()
  editor.value = null
}

function clearSelection() {
  selected.value.clear()
}
</script>

<template>
  <section class="records-panel" aria-labelledby="meals-heading">
    <header class="record-heading">
      <h2 id="meals-heading">餐食清单</h2>
      <p v-if="goal" class="goal-summary">{{ goalLabel(goal) }}</p>
      <div class="meal-actions">
        <button v-if="!needsMigration" type="button" class="planner-button goal-button" :disabled="unavailable" @click="emit('goal')">
          <Target aria-hidden="true" />{{ goal ? '修改每日目标' : '设置每日目标' }}
        </button>
        <button type="button" class="planner-button primary" :disabled="unavailable" @click="addFood">
          <Plus aria-hidden="true" />新增食物
        </button>
      </div>
    </header>
    <p v-if="needsMigration" class="form-message" role="status">
      当前仍可记录餐食。请在 Supabase 中按顺序执行剩余的餐食迁移并刷新页面，以启用全部字段和每日营养目标。
    </p>
    <div v-if="foods.length" class="food-filters">
      <div class="record-presets" role="group" aria-label="按餐次筛选">
        <button type="button" class="planner-button" :aria-pressed="!meal" @click="meal = null">全部</button>
        <button v-for="(label, key) in MEALS" :key="key" type="button" class="planner-button"
          :aria-pressed="meal === key" @click="meal = key">{{ label }}</button>
      </div>
      <label class="record-field food-search">
        <Search aria-hidden="true" />
        <input v-model="query" type="search" aria-label="搜索食物" placeholder="搜索食物">
      </label>
      <label class="record-field">
        <select v-model="rating" aria-label="按评级筛选">
          <option value="">全部评级</option>
          <option v-for="(label, value) in FOOD_RATINGS" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <FoodSortMenu v-model="sort" />
    </div>
    <div v-if="error" class="record-error">
      <span role="alert">{{ error }}</span>
      <button type="button" class="planner-button" :disabled="loading || busy" @click="emit('retry')">重试</button>
    </div>
    <p v-else-if="loading && !foods.length" class="record-empty" role="status">正在读取餐食清单…</p>
    <div v-else-if="!foods.length" class="empty-foods">
      <Utensils aria-hidden="true" />
      <p>还没有食物</p>
      <p class="record-empty">点「新增食物」添加常吃的单品或整餐。</p>
    </div>
    <div v-else-if="!visibleFoods.length" class="empty-foods">
      <p role="status">没有符合条件的食物</p>
      <button type="button" class="planner-button" @click="resetFilters">清除筛选</button>
    </div>
    <table v-else class="record-table food-table" aria-label="餐食备选">
      <thead>
        <tr>
          <th scope="col">食物（可多选）</th>
          <th scope="col">份量</th>
          <th v-for="{ key, label } in NUTRITION_METRICS" :key="key" scope="col" class="sort-heading"
            :aria-sort="sort?.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined">
            <button type="button" class="sort-column" :title="sortHint(key)" @click="sort = nextSort(key)">
              {{ label }}
              <ChevronsUpDown v-if="sort?.key !== key" aria-hidden="true" />
              <ArrowDown v-else-if="sort.direction === 'desc'" aria-hidden="true" />
              <ArrowUp v-else aria-hidden="true" />
            </button>
          </th>
          <th scope="col">适用餐次</th>
          <th scope="col">评级</th>
          <th scope="col">备注</th>
          <th scope="col">操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="food in visibleFoods" :key="food.id" :class="{ chosen: selected.has(food.id) }">
          <td class="food-name">
            <label>
              <input v-model="selected" type="checkbox" :value="food.id" :disabled="unavailable"
                :aria-label="'选择 ' + food.name">
              {{ food.name }}
            </label>
          </td>
          <td class="amount">{{ foodAmountLabel(food) }}</td>
          <td v-for="{ key, label, unit } in NUTRITION_METRICS" :key="key"
            :class="[key === 'calories' ? 'calories' : 'nutrient', { sorted: sort?.key === key }]">
            <span v-if="key !== 'calories'">{{ label }}</span>{{ food[key] == null ? '—' : `${food[key]} ${unit}` }}
          </td>
          <td class="meal-types">{{ food.meals.map((item) => MEALS[item]).join('、') }}</td>
          <td class="food-rating"><span :class="food.rating">{{ FOOD_RATINGS[food.rating] }}</span></td>
          <td class="food-note" :class="{ empty: !food.note }">
            <span :title="food.note">{{ food.note || '—' }}</span>
          </td>
          <td class="food-tools">
            <div class="meal-actions">
              <button type="button" class="planner-button" :disabled="unavailable || selectedFoods.length > 0"
                :aria-label="'记录 ' + food.name" @click="emit('record', [food], meal)">记录</button>
              <button type="button" class="planner-button icon-button" :disabled="unavailable"
                :aria-label="'编辑 ' + food.name" title="编辑" @click="editor = { action: 'edit', food }">
                <Pencil aria-hidden="true" />
              </button>
              <button type="button" class="planner-button icon-button" :disabled="unavailable"
                :aria-label="'删除 ' + food.name" title="删除" @click="editor = { action: 'delete', food }">
                <Trash2 aria-hidden="true" />
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-if="selectedFoods.length" class="selection-bar">
      <span role="status">已选 {{ selectedFoods.length }} 项</span>
      <button type="button" class="planner-button" :disabled="busy" @click="clearSelection">清空选择</button>
      <button type="button" class="planner-button primary" :disabled="unavailable"
        @click="emit('record', selectedFoods, meal)">记录</button>
    </div>
    <FoodEditor v-if="editor" :action="editor.action" :food="editor.food" :save-food="saveFood" :delete-food="deleteFood"
      :busy="busy" :mutation-error="mutationError" :needs-migration="needsMigration"
      @close="editor = null" @saved="finishEdit" />
  </section>
</template>

<style scoped>
.meal-actions,
.selection-bar,
.food-name label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.meal-actions { justify-content: end; }
.goal-summary { color: var(--dp-sub); font-size: 13px; overflow-wrap: anywhere; }
#app .record-heading .goal-summary { margin-inline-start: auto; }
.food-filters {
  display: grid;
  align-items: center;
  grid-template-columns: 1fr minmax(140px, 220px) auto;
  gap: 8px;
  margin-bottom: 10px;
}
.food-search { position: relative; }
.food-search .lucide {
  position: absolute;
  inset: 50% auto auto 9px;
  transform: translateY(-50%);
  pointer-events: none;
}
#app .food-search input { padding-inline-start: 30px; }
.empty-foods {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 40px 0;
  color: var(--dp-sub);
}
#app .empty-foods .lucide {
  width: 26px;
  height: 26px;
  margin-bottom: 4px;
}
#app .food-table td { vertical-align: middle; }
#app .food-table .sort-heading { padding: 0; }
#app .sort-column {
  display: flex;
  align-items: center;
  gap: 3px;
  width: 100%;
  min-height: 34px;
  padding: 4px 6px;
  border: 0;
  background: transparent;
  white-space: nowrap;
}
#app .sort-column .lucide { width: 14px; height: 14px; }
#app .sort-column:hover { background: var(--dp-column); color: var(--dp-accent); }
#app .sort-heading[aria-sort] .sort-column {
  color: var(--dp-accent);
  background: var(--dp-select);
  box-shadow: inset 0 -2px var(--dp-accent);
  font-weight: 620;
}
.food-table .sorted { color: var(--dp-accent); font-weight: 620; }
.food-table tr.chosen, .food-table .sorted { background: var(--dp-column); }
.food-table tr.chosen .sorted { background: var(--dp-select); }
.food-name {
  width: 16%;
  font-weight: 620;
  overflow-wrap: anywhere;
}
.food-name label { cursor: pointer; min-height: 34px; }
.food-name input {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--dp-accent);
}
.amount,
.meal-types { color: var(--dp-sub); }
.amount,
.nutrient,
.calories { overflow-wrap: anywhere; }
.calories { font-weight: 620; }
.nutrient { min-width: 52px; }
.nutrient span { display: none; }
.food-rating span {
  display: inline-block;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--dp-bg);
  color: var(--dp-sub);
  font-size: 12px;
  white-space: nowrap;
}
.food-rating .recommended {
  color: var(--dp-accent);
  background: var(--dp-select);
}
.food-rating .sometimes {
  color: light-dark(#815519, #f9d395);
  background: light-dark(#fbf0d9, #56432a);
}
.food-rating .avoid {
  color: var(--dp-danger);
  background: light-dark(#fae6df, #503632);
}
.food-note {
  width: 18%;
  color: var(--dp-sub);
}
.food-note span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.food-tools { width: 1%; }
.food-tools .meal-actions { gap: 4px; }
#app .food-tools .icon-button {
  color: var(--dp-sub);
  border-color: transparent;
  background: transparent;
}
#app .food-tools .icon-button:hover { background: var(--dp-select); }
.selection-bar {
  position: sticky;
  bottom: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
  padding: 8px;
  border-radius: 10px;
  background: var(--dp-select);
  box-shadow: 0 3px 12px var(--dp-shadow);
}
.selection-bar span { margin-inline-end: auto; color: var(--dp-accent); }
@media (width > 760px) {
  #app .food-table :is(.calories, .nutrient) { padding-inline: 6px; }
  .calories { min-width: 72px; }
  .amount { min-width: 48px; }
}
@media (760px < width <= 959px) {
  .food-name { width: 15%; }
  .food-note { width: 11%; }
  .meal-types { text-wrap: balance; }
}
@media (max-width: 760px) {
  #app .record-heading .goal-summary { order: 1; width: 100%; margin: 0; font-size: 12px; }
  .food-filters { grid-template-columns: minmax(0, 1fr) auto auto; }
  .record-presets { grid-column: 1 / -1; }
  .record-presets button { flex: 1; }
  .food-table, .food-table tbody { display: block; }
  .food-table thead { display: none; }
  .food-table tr {
    display: grid;
    grid-template-columns: fit-content(62%) minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px 10px;
    border-top: 1px solid var(--dp-line);
    padding: 8px 0;
  }
  #app .food-table td {
    width: auto;
    border: 0;
    padding: 0;
  }
  .food-name { grid-column: 1 / 3; font-size: 14px; }
  .food-rating { grid-row: 1; grid-column: 3; text-align: end; }
  .calories, .nutrient + .nutrient { grid-column: 2 / -1; }
  .nutrient span { display: inline; color: var(--dp-sub); margin-inline-end: 6px; }
  .food-table .sorted {
    justify-self: start;
    border-radius: 4px;
    box-shadow: 0 0 0 2px var(--dp-column);
  }
  .food-table .sorted span { color: inherit; }
  .meal-types { grid-column: 1 / -1; font-size: 12px; }
  .food-note { grid-column: 1 / -1; min-width: 0; font-size: 12px; }
  .food-note.empty { display: none; }
  .food-note span::before { content: '备注　'; font-weight: 600; }
  .food-tools { grid-column: 1 / -1; }
  .food-tools .meal-actions button:first-child { margin-inline-end: auto; }
}
@media (max-width: 420px) {
  .food-filters { gap: 6px; }
  .record-heading .meal-actions { width: 100%; justify-content: space-between; flex-wrap: wrap; }
  #app .goal-button, .selection-bar { font-size: 13px; }
  #app .record-presets button { padding-inline: 4px; }
}
@media (max-width: 360px) {
  .food-filters { grid-template-columns: 1fr 1fr; }
  .food-search { grid-column: 1 / -1; }
}
@media (pointer: coarse) {
  #app .sort-column { min-height: 44px; }
}
</style>
