<script setup lang="ts">
import { ChevronLeft, ChevronRight, Pencil, Plus, Utensils } from '@lucide/vue'
import { computed, ref, useId, watch } from 'vue'
import MealNutritionValues from './MealNutritionValues.vue'
import {
  MEALS, entryAmountLabel, goalLabel, nutritionProgress,
  type MealEntry, type MealGoal, type MealType,
} from '../domain/meals'

const props = defineProps<{
  compact: boolean
  dayView: boolean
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
  open: []
  back: []
  edit: [entry: MealEntry]
  add: [meal: MealType]
  goal: []
  retry: []
}>()

const activeMeal = defineModel<MealType | null>('activeMeal', { required: true })
const tabsId = useId()
const mealTypes = Object.keys(MEALS) as MealType[]
const groups = computed(() => mealTypes.map(meal => ({
  meal, items: props.entries.filter(entry => entry.meal === meal),
})))
const current = computed(() => groups.value.find(group => group.meal === activeMeal.value)
  ?? groups.value.find(group => group.items.length) ?? groups.value[0])
const mealCount = computed(() => groups.value.filter(group => group.items.length > 0).length)
const progress = computed(() => nutritionProgress(props.entries, props.goal))
const diary = ref<HTMLElement | null>(null)

function navigateTabs(event: KeyboardEvent) {
  const index = mealTypes.indexOf(current.value.meal)
  const count = mealTypes.length
  let next: number
  switch (event.key) {
    case 'ArrowRight': next = (index + 1) % count; break
    case 'ArrowLeft': next = (index + count - 1) % count; break
    case 'Home': next = 0; break
    case 'End': next = count - 1; break
    default: return
  }
  event.preventDefault()
  activeMeal.value = mealTypes[next]
  document.getElementById(tabsId + '-' + mealTypes[next])?.focus({ preventScroll: true })
}

// The loading state can fit below the calendar while the actual records cannot.
watch(() => props.loading, (loading) => {
  if (!loading && !props.compact && diary.value?.contains(document.activeElement)) {
    diary.value.scrollIntoView({ block: 'nearest' })
  }
}, { flush: 'post' })
</script>

<template>
  <section ref="diary" class="day-section daily-meals" :class="{ compact }"
    :aria-labelledby="compact ? 'day-meals-summary' : 'day-meals-title'">
    <div v-if="!compact" class="meal-toolbar">
      <button type="button" data-page-toggle class="planner-button return-day" @click="emit('back')">
        <ChevronLeft :size="15" aria-hidden="true" />{{ dayView ? '返回概览' : '返回日程' }}
      </button>
      <button v-if="date <= today" type="button" class="planner-button primary add-meal" :disabled="busy" @click="emit('add', current.meal)">
        <Plus :size="14" aria-hidden="true" />{{ date === today ? '记一餐' : '补记一餐' }}
      </button>
    </div>
    <div class="section-heading">
      <h3 :id="compact ? 'day-meals-summary' : 'day-meals-title'">
        <Utensils v-if="dayView" :size="16" aria-hidden="true" />当日饮食
      </h3>
      <span v-if="mealCount && !error && !loading" class="meal-count">{{ mealCount }} 餐已记</span>
      <span v-if="!compact && date < today && !goal && !loading && !error">当天未设置目标</span>
      <button v-if="!compact && date === today && !loading && !error && !needsMigration" type="button" class="goal-button"
        :aria-label="goal ? '修改每日目标' : '设置每日目标'" :disabled="busy" @click="emit('goal')">
        {{ goal ? '每日目标' : '设置目标' }}<Pencil :size="12" aria-hidden="true" />
      </button>
    </div>
    <div v-if="error" class="meal-error" role="alert">
      {{ error }}
      <button type="button" class="planner-button" :disabled="loading" @click="emit('retry')">重试</button>
    </div>
    <p v-else-if="loading" class="empty-agenda" role="status">正在读取饮食记录…</p>
    <div v-else-if="date > today" class="meal-summary">
      <span v-if="goal && !compact">目标 · {{ goalLabel(goal) }}</span>
      <span>到当天后可以记录饮食</span>
    </div>
    <div v-else :class="{ 'meal-columns': dayView && !compact && progress.length > 0 }">
      <div v-if="progress.length" class="nutrition-summary">
        <div v-for="item in progress" :key="item.key" class="goal-progress"
          :class="{ over: item.remaining !== null && item.remaining < 0 }">
          <div class="meal-summary">
            <span>{{ item.label }}</span>
            <span class="goal-value">
              <template v-if="item.missing && item.total !== null">已知 </template>
              <strong>{{ item.consumed ?? '—' }}</strong><span v-if="item.target !== null" class="target"> / {{ item.target }}</span>
              {{ item.unit }}
            </span>
            <span v-if="item.missing" class="goal-status">{{ item.missing }} 项未填</span>
            <span v-else-if="!compact && item.remaining === 0" class="goal-status">已达标</span>
            <span v-else-if="!compact && item.remaining !== null" class="goal-status">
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
      <p v-else-if="compact" class="empty-agenda">暂无饮食记录</p>
      <div v-if="!compact" class="meal-details">
        <div role="tablist" class="meal-tabs" aria-label="选择餐次" @keydown="navigateTabs">
          <button v-for="group in groups" :key="group.meal" :id="tabsId + '-' + group.meal"
            type="button" role="tab" :aria-controls="tabsId + '-panel'" :aria-label="MEALS[group.meal]"
            :aria-selected="current.meal === group.meal" :tabindex="current.meal === group.meal ? 0 : -1"
            :aria-description="group.items.length ? group.items.length + ' 项' : '暂无记录'"
            @click="activeMeal = group.meal">
            {{ MEALS[group.meal] }}<small v-if="group.items.length">{{ group.items.length }}</small>
          </button>
        </div>
        <div class="meal-group" role="tabpanel" :id="tabsId + '-panel'" :aria-labelledby="tabsId + '-' + current.meal">
          <h4 v-if="current.items.length">
            {{ MEALS[current.meal] }}合计
            <MealNutritionValues :entries="current.items" :name="MEALS[current.meal] + '合计'" />
          </h4>
          <p v-else class="empty-agenda">{{ MEALS[current.meal] }}暂无记录</p>
          <button v-for="item in current.items" :key="item.id" type="button" class="meal-item"
            :disabled="busy" @click="emit('edit', item)">
            <span class="dp-sr-only">编辑{{ MEALS[current.meal] }}记录</span>
            <span class="item-detail">
              <span>{{ item.name }}</span>
              <small>{{ entryAmountLabel(item) }}</small>
            </span>
            <MealNutritionValues inline :entries="[item]" />
          </button>
        </div>
      </div>
    </div>
    <button v-if="compact" class="planner-button view-meals" type="button" data-page-toggle @click="emit('open')">
      查看饮食<ChevronRight :size="15" aria-hidden="true" />
    </button>
  </section>
</template>

<style scoped>
.daily-meals {
  container-type: inline-size;
}

.daily-meals.compact { align-self: start; }
.compact .meal-summary { font-size: 13px; }
.compact .goal-value { margin-inline-start: auto; }
.compact .goal-status { flex-basis: 100%; }
.compact .nutrition-summary { gap: 11px; }
.compact .target { color: var(--dp-sub); font-size: 12px; }
#app .view-meals {
  width: 100%;
  justify-content: space-between;
  gap: 3px;
  margin-top: 16px;
  border: 0;
  color: var(--dp-accent);
  background: var(--dp-select);
  font-size: 13px;
  font-weight: 600;
}
#app .view-meals:hover { filter: brightness(.96); }

.meal-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-bottom: 12px;
}
#app .return-day { border: 0; color: var(--dp-accent); padding-inline: 2px 6px; gap: 2px; font-size: 13px; }
#app .meal-toolbar .add-meal { padding-inline: 7px; }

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
.item-detail small,
.meal-item .nutrition-values { color: var(--dp-sub); }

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

#app .meal-item:enabled:is(:hover,:focus-visible),
#app .goal-button:enabled:is(:hover,:focus-visible) { background: var(--dp-select); }

.section-heading { flex-wrap: wrap; }
.meal-count { margin-inline-start: 4px; }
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

.meal-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 3px;
  margin: 16px 0 6px;
  padding: 3px;
  background: var(--dp-bg);
  border-radius: 9px;
}

#app .meal-tabs button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  padding: 3px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dp-sub);
  font-size: 13px;
}
#app .meal-tabs [aria-selected=false]:hover { background: var(--dp-select); }
#app .meal-tabs [aria-selected=true] {
  color: var(--dp-on-accent);
  background: var(--dp-accent);
  font-weight: 600;
}
.meal-tabs small { font-size: 11px; }
.meal-group .empty-agenda { text-align: center; }
.meal-group h4 {
  margin: 0;
  padding: 4px 6px;
  border-bottom: 1px solid var(--dp-grid);
  font-size: 13px;
  min-height: 38px;
}

.meal-group h4 .nutrition-values { font-weight: 620; }

#app .meal-item {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  min-height: 40px;
  gap: 2px 6px;
  padding: 6px;
  font-size: 13px;
  text-align: start;
}

.item-detail {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 1px 6px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.item-detail small { font-size: 12px; }

@container (max-width: 325px) {
  .meal-group h4, #app .meal-item { padding-inline: 3px; }
  #app .meal-item { font-size: 12px; column-gap: 4px; }
  .item-detail { column-gap: 4px; }
}

@container (max-width: 185px) {
  .compact .target { display: none; }
  .compact .meal-summary { gap: 2px; font-size: 12px; }
  .compact .goal-value { font-size: 11px; }
  .compact .goal-value strong { font-size: 13px; }
  .compact .nutrition-summary { gap: 7px; }
  #app .view-meals { padding-inline: 5px; margin-top: 9px; }
}

@container (max-width: 225px) {
  .goal-button svg, .section-heading .meal-count { display: none; }
}

@container (max-width: 264px) {
  .goal-status { flex-basis: 100%; margin-inline-start: 0; }
}

@container (min-width: 612px) {
  .nutrition-summary { grid-template-columns: repeat(auto-fit, minmax(188px, 1fr)); }
}

@container (min-width: 660px) {
  .meal-columns {
    display: grid;
    grid-template-columns: max(265px, 35%) minmax(0, 1fr);
    gap: 18px;
  }
  .meal-columns .nutrition-summary {
    align-self: start;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .meal-columns .meal-details {
    border-inline-start: 1px solid var(--dp-grid);
    padding-inline-start: 18px;
  }
  .meal-columns .meal-tabs { margin-top: 0; }
}

@media (pointer: coarse) {
  #app .goal-button, #app .meal-item, #app .meal-tabs button { min-height: 44px; }
}
</style>
