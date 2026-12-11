<script setup lang="ts">
import { Pencil, Plus } from '@lucide/vue'
import { computed } from 'vue'
import {
  MEALS, entryAmountLabel, entryCalories, goalLabel, nutritionProgress, totalCalories,
  type MealEntry, type MealGoal, type MealType,
} from '../domain/meals'

const props = defineProps<{
  entries: MealEntry[]
  goal: MealGoal | null
  needsMigration: boolean
  loading: boolean
  error: string
  busy: boolean
  date: string
  today: string
}>()

const emit = defineEmits<{
  edit: [entry: MealEntry]
  add: []
  goal: []
  retry: []
}>()

const groups = computed(() => (Object.keys(MEALS) as MealType[]).map((meal) => {
  const items = props.entries.filter((entry) => entry.meal === meal)
  return { meal, items, calories: totalCalories(items) }
}))
const progress = computed(() => nutritionProgress(props.entries, props.goal))
</script>

<template>
  <section class="day-section daily-meals" aria-labelledby="day-meals-title">
    <div class="section-heading">
      <h3 id="day-meals-title">当日饮食</h3>
      <span v-if="date < today && !goal && !loading && !error">当天未设置目标</span>
      <button v-if="date === today && !loading && !error && !needsMigration" type="button" class="goal-button"
        :aria-label="goal ? '修改每日目标' : '设置每日目标'" :disabled="busy" @click="emit('goal')">
        {{ goal ? '每日目标' : '设置目标' }}<Pencil :size="12" aria-hidden="true" />
      </button>
      <button v-if="date <= today" type="button" class="planner-button add-meal" :disabled="busy" @click="emit('add')">
        <Plus :size="14" aria-hidden="true" />{{ date === today ? '记一餐' : '补记一餐' }}
      </button>
    </div>
    <div v-if="error" class="meal-error" role="alert">
      {{ error }}
      <button type="button" class="planner-button" :disabled="loading" @click="emit('retry')">重试</button>
    </div>
    <p v-else-if="loading" class="empty-agenda" role="status">正在读取饮食记录…</p>
    <div v-else-if="date > today" class="meal-summary">
      <span v-if="goal">目标 · {{ goalLabel(goal) }}</span>
      <span>到当天后可以记录饮食</span>
    </div>
    <template v-else>
      <div v-if="progress.length" class="nutrition-summary">
        <div v-for="item in progress" :key="item.key" class="goal-progress"
          :class="{ over: item.remaining !== null && item.remaining < 0 }">
          <div class="meal-summary">
            <span>{{ item.label }}</span>
            <span class="goal-value">
              <template v-if="item.missing && item.total !== null">已知 </template>
              <strong>{{ item.consumed ?? '—' }}</strong><template v-if="item.target !== null"> / {{ item.target }}</template>
              {{ item.unit }}
            </span>
            <span v-if="item.missing" class="goal-status">{{ item.missing }} 项未填</span>
            <span v-else-if="item.remaining === 0" class="goal-status">已达标</span>
            <span v-else-if="item.remaining !== null" class="goal-status">
              {{ item.remaining < 0 ? '超出' : '剩余' }} {{ Math.abs(item.remaining) }} {{ item.unit }}
            </span>
          </div>
          <div v-if="item.target !== null && item.total !== null" class="goal-track" role="progressbar"
            :aria-label="'每日' + item.label + '目标'" aria-valuemin="0" :aria-valuemax="item.target"
            :aria-valuenow="Math.min(item.total, item.target)"
            :aria-valuetext="(item.missing ? '已知 ' : '') + item.consumed + ' / ' + item.target + ' ' + item.unit">
            <div :style="{ width: Math.min(item.total / item.target * 100, 100) + '%' }"></div>
          </div>
        </div>
      </div>
      <p v-else class="empty-agenda">暂无饮食记录</p>
      <div v-if="entries.length" class="meal-groups">
        <div v-for="group in groups" :key="group.meal" class="meal-group">
          <h4>
            {{ MEALS[group.meal] }}
            <span>{{ group.items.length ? group.calories + ' kcal' : '暂无记录' }}</span>
          </h4>
          <button v-for="item in group.items" :key="item.id" type="button" class="meal-item" :disabled="busy"
            :title="'编辑' + item.name" @click="emit('edit', item)">
            <span class="dp-sr-only">编辑{{ MEALS[group.meal] }}记录</span>
            <span class="item-detail">
              <span>{{ item.name }}</span>
              <small>{{ entryAmountLabel(item) }}</small>
            </span>
            <span class="item-calories">{{ entryCalories(item) }} kcal</span>
            <Pencil :size="12" aria-hidden="true" />
          </button>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.daily-meals {
  container-type: inline-size;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--dp-line);
}

#app .add-meal,
.meal-error,
.meal-summary,
.goal-progress {
  font-size: 12px;
}

.meal-error,
.meal-summary,
.meal-group h4 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px 8px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}

.meal-summary,
.goal-progress,
.meal-group h4 span,
.item-detail small,
.item-calories,
.meal-item svg { color: var(--dp-sub); }

.meal-summary strong {
  font-size: 16px;
  color: var(--dp-ink);
}

#app .goal-button,
#app .meal-item {
  border: 0;
  border-radius: 6px;
  background: transparent;
}

#app .goal-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-inline-start: auto;
  min-height: 30px;
  padding: 4px;
  color: var(--dp-accent);
  font-size: 12px;
}

#app :is(.meal-item,.goal-button):hover { background: var(--dp-select); }

.section-heading { flex-wrap: wrap; }
.nutrition-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px 24px;
  font-variant-numeric: tabular-nums;
}
.goal-progress { container-type: inline-size; }
.goal-progress .meal-summary { justify-content: flex-start; align-items: baseline; }
.goal-value { color: var(--dp-ink); }
.goal-status { margin-inline-start: auto; }

.goal-track {
  margin-top: 5px;
  height: 5px;
  border-radius: 5px;
  background: var(--dp-line);
}

.goal-track div {
  height: 100%;
  border-radius: inherit;
  background: var(--dp-accent);
}

.meal-error,
.over .goal-status { color: var(--dp-danger); }
.over .goal-track div { background: var(--dp-danger); }

.meal-groups {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px 18px;
  margin-top: 12px;
}

.meal-group h4 {
  margin: 0;
  padding: 5px 0;
  border-top: 1px solid var(--dp-grid);
  font-size: 13px;
}

.meal-group h4 span { font-size: 12px; font-weight: 500; }

#app .meal-item {
  width: 100%;
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 6px;
  padding: 5px 2px;
  min-height: 36px;
  text-align: left;
  font-size: 13px;
}

.item-detail {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 1px 6px;
  overflow-wrap: anywhere;
}

.item-detail small,
.item-calories { font-size: 12px; }
.item-calories { max-width: 9em; overflow-wrap: anywhere; }

@container (min-width: 460px) {
  .meal-groups { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@container (max-width: 225px) {
  .goal-button svg { display: none; }
  #app .add-meal { padding-inline: 5px; }
}

@container (max-width: 264px) {
  .goal-status { flex-basis: 100%; margin-inline-start: 0; }
}

@container (min-width: 612px) {
  .nutrition-summary { grid-template-columns: repeat(auto-fit, minmax(188px, 1fr)); }
}

@container (min-width: 940px) {
  .meal-groups { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

@media (pointer: coarse) {
  #app :is(.goal-button,.meal-item) { min-height: 44px; }
}
</style>
