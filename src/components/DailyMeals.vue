<script setup lang="ts">
import { Pencil, Plus } from '@lucide/vue'
import { computed } from 'vue'
import { MEALS, entryCalories, totalCalories, type MealEntry, type MealType } from '../domain/meals'

const props = defineProps<{
  entries: MealEntry[]
  goal: number | null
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
const total = computed(() => totalCalories(props.entries))
const remaining = computed(() => props.goal === null ? null : Math.round((props.goal - total.value) * 10) / 10)
</script>

<template>
  <section class="day-section daily-meals" aria-labelledby="day-meals-title">
    <div class="section-heading">
      <h3 id="day-meals-title">当日饮食</h3>
      <button v-if="date <= today" type="button" class="planner-button add-meal" :disabled="busy" @click="emit('add')">
        <Plus :size="14" aria-hidden="true" />{{ date === today ? '记一餐' : '补记一餐' }}
      </button>
    </div>
    <p v-if="date > today" class="future-hint">到当天后可以记录饮食</p>
    <div v-else-if="error" class="meal-error" role="alert">
      {{ error }}
      <button type="button" class="planner-button" :disabled="loading" @click="emit('retry')">重试</button>
    </div>
    <p v-else-if="loading" class="empty-agenda" role="status">正在读取饮食记录…</p>
    <template v-else>
      <div class="meal-summary">
        <span v-if="entries.length || goal !== null">已摄入 <strong>{{ total }}</strong> kcal</span>
        <span v-else>暂无饮食记录</span>
        <button type="button" class="goal-button" :disabled="busy" @click="emit('goal')">
          <span v-if="goal !== null" class="dp-sr-only">修改每日热量</span>
          {{ goal === null ? '设置热量目标' : '目标 ' + goal + ' kcal' }}
          <Pencil :size="12" aria-hidden="true" />
        </button>
      </div>
      <div v-if="goal !== null && remaining !== null" class="goal-progress" :class="{ over: remaining < 0 }">
        <div class="goal-track" role="progressbar" aria-label="每日热量目标" aria-valuemin="0"
          :aria-valuemax="goal" :aria-valuenow="Math.min(total, goal)" :aria-valuetext="total + ' / ' + goal + ' kcal'">
          <div :style="{ width: Math.min(total / goal * 100, 100) + '%' }"></div>
        </div>
        <span>{{ remaining < 0 ? '超出' : '剩余' }} {{ Math.abs(remaining) }} kcal</span>
      </div>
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
              <small>{{ item.amount }} {{ item.unit }}</small>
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
  min-height: 30px;
  padding: 4px;
  color: var(--dp-accent);
}

#app :is(.meal-item,.goal-button):hover { background: var(--dp-select); }

.goal-progress {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-top: 3px;
}

.goal-track {
  flex: 1 0 60px;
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
.over { color: var(--dp-danger); }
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

@container (min-width: 940px) {
  .meal-groups { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}

@media (pointer: coarse) {
  #app :is(.goal-button,.meal-item) { min-height: 44px; }
}
</style>
