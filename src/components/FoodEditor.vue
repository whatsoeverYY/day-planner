<script setup lang="ts">
import { ref } from 'vue'
import { FOOD_RATINGS, FOOD_UNITS, MEALS, validateFood, type Food } from '../domain/meals'
import MealDialog from './MealDialog.vue'

const props = defineProps<{
  action: 'create' | 'edit' | 'delete'
  food: Food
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
const formError = ref('')

async function submit() {
  if (props.busy) return
  const food = { ...draft.value, name: draft.value.name.trim(), calories: Number(calories.value) }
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
        <div class="nutrition">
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
          <label class="record-field">
            <span>对应热量 (kcal)</span>
            <input v-model.number="calories" type="number" inputmode="decimal" min="0" step="any" required :disabled="busy">
          </label>
        </div>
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
.nutrition {
  display: flex;
  gap: 8px;
}
.nutrition .record-field { flex: 1; }
.nutrition .record-field:nth-child(2) { flex: 0 0 24%; }
.nutrition .record-field:last-child { flex: 1.3; }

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
