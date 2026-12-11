<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  MEALS, NUTRITION_METRICS, displayGrams, displayedCount, entryAmountLabel, foodAmountLabel, netQuantity, nutritionTotals,
  validateEntry, type MealEntry,
} from '../domain/meals'
import MealDialog from './MealDialog.vue'
import MealNutritionValues from './MealNutritionValues.vue'

const props = defineProps<{
  entries: MealEntry[]
  editing: boolean
  today: string
  busy: boolean
  error: string
}>()
const emit = defineEmits<{
  save: [entries: MealEntry[]]
  remove: [id: string]
  close: []
}>()

const date = ref(props.entries[0].date)
const meal = ref(props.entries[0].meal)
const portions = ref(props.entries.map(entry => ({ ...entry })))
const confirmingRemoval = ref(false)
const records = computed(() => portions.value.map(entry => ({
  ...entry, date: date.value, meal: meal.value,
})))
const validation = computed(() => {
  for (const entry of records.value) {
    const message = validateEntry(entry)
    if (message) return message
  }
  return ''
})
const totals = computed(() => validation.value ? null : nutritionTotals(records.value))
const nutrients = NUTRITION_METRICS.filter(metric => metric.key !== 'calories')

function referenceLabel(entry: MealEntry) {
  return foodAmountLabel({
    amount: entry.baseAmount, unit: entry.unit, netAmount: entry.baseNetAmount, netUnit: entry.netUnit,
  })
}

function displayedAmount(entry: MealEntry) {
  if (!Number.isFinite(entry.amount)) return ''
  if (entry.byNet && entry.netAmount) return netQuantity(entry.amount, entry.netAmount)
  return displayedCount(entry)
}

function changeAmount(entry: MealEntry, event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  entry.amount = entry.byNet && entry.netAmount ? value / entry.netAmount : value
}

function save() {
  if (!props.busy && !validation.value) emit('save', records.value)
}
</script>

<template>
  <MealDialog :title="editing ? '编辑饮食记录' : '记录到当天'" :busy="busy" @close="emit('close')">
    <div class="entry-fields">
      <label class="form-group">
        <span>日期</span>
        <input v-model="date" type="date" min="0001-01-01" :max="today" :disabled="busy" required>
      </label>
      <fieldset class="form-group" :disabled="busy">
        <legend>餐次</legend>
        <div class="meal-options">
          <label v-for="(text, key) in MEALS" :key="key" class="type-option">
            <input v-model="meal" type="radio" name="meal" :value="key">
            <span>{{ text }}</span>
          </label>
        </div>
      </fieldset>
      <section class="portions" aria-labelledby="portion-heading">
        <h3 id="portion-heading">实际食用量</h3>
        <div v-for="entry in portions" :key="entry.id" class="portion">
          <div class="food-label">
            <strong>{{ entry.name }}</strong>
            <small>{{ referenceLabel(entry) }} · {{ entry.baseCalories }} kcal</small>
          </div>
          <div class="amount-input">
            <input :value="displayedAmount(entry)" @input="changeAmount(entry, $event)" :aria-label="entry.name + '实际食用量'"
              type="number" inputmode="decimal" min="0" step="any" :disabled="busy" required>
            <select v-if="entry.netUnit" v-model="entry.byNet" :aria-label="entry.name + '食用量单位'"
              :disabled="busy || !entry.netAmount || entry.netAmount <= 0">
              <option :value="false">{{ entry.unit }}</option>
              <option :value="true">{{ entry.netUnit }}</option>
            </select>
            <span v-else>{{ entry.unit }}</span>
          </div>
          <div class="portion-values">
            <span v-if="validateEntry(entry)">—</span>
            <MealNutritionValues v-else :entries="[entry]" :name="entry.name" />
          </div>
          <div v-if="entry.netUnit" class="net-details">
            <label v-if="!entry.byNet">
              本次每{{ entry.unit }}
              <input v-model.number="entry.netAmount" :aria-label="entry.name + '本次每' + entry.unit + '净含量'"
                type="number" inputmode="decimal" min="0" step="any" :disabled="busy" required>
              {{ entry.netUnit }}
            </label>
            <span v-else>每{{ entry.unit }} {{ entry.netAmount }} {{ entry.netUnit }}</span>
            <button v-if="!entry.byNet && entry.netAmount !== entry.baseNetAmount" type="button" class="reset-net"
              :disabled="busy" @click="entry.netAmount = entry.baseNetAmount">恢复默认</button>
            <span v-if="!validateEntry(entry)" class="converted" aria-live="polite">{{ entryAmountLabel(entry) }}</span>
          </div>
        </div>
      </section>
      <div class="meal-total" aria-live="polite">
        <span>{{ editing ? '本项合计' : '本次合计' }}</span>
        <strong>{{ totals?.calories.total ?? '—' }} kcal</strong>
        <div v-if="totals" class="meal-nutrients">
          <span v-for="metric in nutrients" :key="metric.key">
            {{ metric.label }}
            <template v-if="totals[metric.key].total !== null">
              {{ totals[metric.key].missing ? '已知' : '' }} {{ displayGrams(totals[metric.key].total) }} g
            </template>
            <template v-else>未填</template>
          </span>
        </div>
      </div>
      <p v-if="validation || error" class="form-message warning" role="alert">{{ validation || error }}</p>
      <div v-if="confirmingRemoval" class="sheet-actions">
        <button type="button" class="planner-button delete-button" :disabled="busy"
          @click="emit('remove', entries[0].id)">确认删除</button>
        <button type="button" class="planner-button" :disabled="busy" @click="confirmingRemoval = false">取消删除</button>
      </div>
      <div v-else class="sheet-actions">
        <button v-if="editing" type="button" class="planner-button delete-button" :disabled="busy"
          @click="confirmingRemoval = true">删除记录</button>
        <button type="button" class="planner-button" :disabled="busy" @click="emit('close')">取消</button>
        <button type="button" class="planner-button primary" :disabled="busy || !!validation" @click="save">
          {{ busy ? '保存中…' : editing ? '保存修改' : '确认记录' }}
        </button>
      </div>
    </div>
  </MealDialog>
</template>

<style scoped>
.entry-fields { display: grid; gap: 14px; }
.meal-options { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
.type-option { --activity-ink: var(--dp-accent); --activity-bg: var(--dp-select); }
#app #portion-heading { font-size: 12px; font-weight: 400; }
.portions { container-type: inline-size; }
.portion {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 48%);
  align-items: center;
  gap: 6px 8px;
  padding: 10px 0;
  border-bottom: 1px solid var(--dp-grid);
}
.food-label { display: grid; gap: 2px; overflow-wrap: anywhere; }
.food-label small { color: var(--dp-sub); }
.amount-input, .net-details label { display: flex; align-items: center; gap: 5px; font-size: 13px; }
#app .amount-input select { width: 60px; }
.net-details {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  gap: 6px;
  color: var(--dp-sub);
  font-size: 12px;
}
.converted { margin-inline-start: auto; overflow-wrap: anywhere; }
#app .reset-net {
  color: var(--dp-accent);
  padding: 4px;
  border: 0;
  background: transparent;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.portion-values { grid-area: 1 / 2 / 3; display: flex; justify-content: end; color: var(--dp-sub); }
@container (max-width: 315px) {
  .portion { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .portion-values { grid-area: auto; }
}
.meal-total {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: baseline;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--dp-select);
  color: var(--dp-accent);
}
.meal-nutrients {
  display: flex;
  flex-basis: 100%;
  flex-wrap: wrap;
  gap: 4px 14px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.meal-total strong { font-size: 17px; }
#app .portion input { width: 82px; text-align: right; }
@media (max-width: 420px) {
  .sheet-actions { flex-wrap: wrap; }
  .converted { margin-inline-start: 0; flex-basis: 100%; }
}
</style>
