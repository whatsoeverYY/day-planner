<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  FOOD_RATINGS, FOOD_UNITS, MEALS, MEASURE_UNITS, foodAmountLabel, isCountUnit, validateFood,
  type Food, type MeasureUnit,
} from '../domain/meals'
import MealDialog from './MealDialog.vue'

const props = defineProps<{
  action: 'create' | 'edit' | 'delete'
  food: Food
  needsMigration: boolean
  busy: boolean
  mutationError: string
  saveFood: (food: Food, editing: boolean) => Promise<boolean>
  deleteFood: (id: string) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [], saved: [food: Food] }>()

const title = { create: '新增食物', edit: '编辑食物', delete: '删除食物' }[props.action]
const deleting = props.action === 'delete'
const draft = ref({ ...props.food, meals: [...props.food.meals] })
const calories = ref<number | ''>(props.action === 'create' ? '' : props.food.calories)
const proteinGrams = ref<number | ''>(props.food.proteinGrams ?? '')
const carbsGrams = ref<number | ''>(props.food.carbsGrams ?? '')
const netAmount = ref<number | ''>(props.food.netAmount ?? '')
const netUnit = ref<MeasureUnit>(props.food.netUnit ?? '克')
const formError = ref('')
const preparedFood = computed<Food>(() => {
  const perUnit = isCountUnit(draft.value.unit) && netAmount.value !== '' ? netAmount.value : null
  return {
    ...draft.value,
    name: draft.value.name.trim(),
    note: draft.value.note?.trim() ?? '',
    calories: Number(calories.value),
    proteinGrams: proteinGrams.value === '' ? null : proteinGrams.value,
    carbsGrams: carbsGrams.value === '' ? null : carbsGrams.value,
    netAmount: perUnit,
    netUnit: perUnit === null ? null : netUnit.value,
  }
})

async function submit() {
  if (props.busy) return
  const food = preparedFood.value
  formError.value = deleting ? '' : validateFood(food)
  if (formError.value) return

  const success = deleting
    ? await props.deleteFood(food.id)
    : await props.saveFood(food, props.action === 'edit')
  if (success) emit('saved', food)
  else formError.value = props.mutationError || '操作失败，请重试。'
}
</script>

<template>
  <MealDialog :title="title" :busy="busy" @close="emit('close')">
    <form :aria-busy="busy" @submit.prevent="submit">
      <p v-if="deleting" class="confirm-delete">从餐食清单删除「{{ food.name }}」？已记录的饮食会保留。</p>
      <template v-else>
        <label class="record-field">
          <span>食物名称</span>
          <input v-model="draft.name" type="text" required autofocus :disabled="busy">
        </label>
        <div class="serving">
          <label class="record-field">
            <span>份量</span>
            <input v-model.number="draft.amount" type="number" inputmode="decimal" min="0" step="any" required :disabled="busy">
          </label>
          <label class="record-field">
            <span>单位</span>
            <select v-model="draft.unit" :disabled="busy">
              <option v-for="unit in FOOD_UNITS" :key="unit" :value="unit">{{ unit }}</option>
            </select>
          </label>
        </div>
        <div v-if="isCountUnit(draft.unit) && (!needsMigration || food.netUnit)" class="serving">
          <label class="record-field">
            <span>每{{ draft.unit }}净含量（选填）</span>
            <input v-model.number="netAmount" type="number" inputmode="decimal" min="0" step="any" :disabled="busy">
          </label>
          <label class="record-field">
            <span>净含量单位</span>
            <select v-model="netUnit" :disabled="busy">
              <option v-for="unit in MEASURE_UNITS" :key="unit" :value="unit">{{ unit }}</option>
            </select>
          </label>
        </div>
        <div class="nutrition">
          <label class="record-field">
            <span>对应热量 (kcal)</span>
            <input v-model.number="calories" type="number" inputmode="decimal" min="0" step="any" required :disabled="busy">
          </label>
          <label v-if="!needsMigration || food.proteinGrams != null" class="record-field">
            <span>蛋白质 (g)</span>
            <input v-model.number="proteinGrams" type="number" inputmode="decimal" min="0" step="any" placeholder="选填" :disabled="busy">
          </label>
          <label v-if="!needsMigration || food.carbsGrams != null" class="record-field">
            <span>碳水 (g)</span>
            <input v-model.number="carbsGrams" type="number" inputmode="decimal" min="0" step="any" placeholder="选填" :disabled="busy">
          </label>
        </div>
        <p v-if="isCountUnit(draft.unit) && draft.amount > 0 && draft.amount !== 1"
          class="form-message" aria-live="polite">
          以上数值为 {{ foodAmountLabel(preparedFood) }} 的合计。
        </p>
        <fieldset class="form-group" :disabled="busy">
          <legend>适用餐次（可多选）</legend>
          <div class="choices">
            <label v-for="(label, meal) in MEALS" :key="meal" class="type-option">
              <input v-model="draft.meals" type="checkbox" :value="meal">
              {{ label }}
            </label>
          </div>
        </fieldset>
        <fieldset class="form-group" :disabled="busy">
          <legend>评级</legend>
          <div class="choices">
            <label v-for="(label, rating) in FOOD_RATINGS" :key="rating" class="type-option">
              <input v-model="draft.rating" type="radio" name="rating" :value="rating">
              {{ label }}
            </label>
          </div>
        </fieldset>
        <label v-if="!needsMigration || food.note" class="record-field">
          <span>备注（选填）</span>
          <textarea v-model="draft.note" name="note" rows="2" :disabled="busy"></textarea>
        </label>
      </template>
      <p v-if="formError" class="record-error" role="alert">{{ formError }}</p>
      <div class="sheet-actions">
        <button type="button" class="planner-button" :autofocus="deleting" :disabled="busy" @click="emit('close')">取消</button>
        <button type="submit" class="planner-button" :class="deleting ? 'delete-button' : 'primary'" :disabled="busy">
          {{ busy ? '处理中…' : deleting ? '确认删除' : '保存食物' }}
        </button>
      </div>
    </form>
  </MealDialog>
</template>

<style scoped>
.confirm-delete { overflow-wrap: anywhere; }
textarea { resize: vertical; }
.nutrition, .serving {
  display: flex;
  gap: 8px;
}
.nutrition .record-field, .serving .record-field { flex: 1; }
.nutrition .record-field:first-child { flex: 1.2; }
.serving .record-field:last-child { flex: 0 0 max(28%, 78px); }

.choices {
  --activity-ink: var(--dp-accent);
  --activity-bg: var(--dp-select);
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}
.type-option:has(input:checked) {
  color: var(--dp-accent);
  font-weight: 620;
}
</style>
