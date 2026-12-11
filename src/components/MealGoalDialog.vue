<script setup lang="ts">
import { computed, ref } from 'vue'
import { NUTRITION_METRICS, validateGoal, type MealGoal } from '../domain/meals'
import { dayLabel } from '../domain/planner'
import MealDialog from './MealDialog.vue'

const props = defineProps<{ goal: MealGoal | null; today: string; busy: boolean; error: string }>()
const emit = defineEmits<{ save: [goal: MealGoal | null]; close: [] }>()
const draft = ref<Record<keyof MealGoal, number | ''>>({
  calories: props.goal?.calories ?? '',
  proteinGrams: props.goal?.proteinGrams ?? '',
  carbsGrams: props.goal?.carbsGrams ?? '',
})
const prepared = computed<MealGoal | null>(() => {
  const { calories, proteinGrams, carbsGrams } = draft.value
  if (calories === '' && proteinGrams === '' && carbsGrams === '') return null
  return {
    calories: calories === '' ? null : calories,
    proteinGrams: proteinGrams === '' ? null : proteinGrams,
    carbsGrams: carbsGrams === '' ? null : carbsGrams,
  }
})
const validation = computed(() => validateGoal(prepared.value))

function save() {
  if (prepared.value && !validation.value && !props.busy) emit('save', prepared.value)
}
</script>

<template>
  <MealDialog title="每日营养目标" :busy="busy" @close="emit('close')">
    <form @submit.prevent="save">
      <p class="form-message">至少填写一项。留空并保存可清除该项目标。</p>
      <label v-for="metric in NUTRITION_METRICS" :key="metric.key" class="form-group">
        <span>{{ metric.label }}（{{ metric.unit }}）</span>
        <input v-model.number="draft[metric.key]" type="number" placeholder="未设置" :disabled="busy"
          :inputmode="metric.key === 'calories' ? 'numeric' : 'decimal'" :autofocus="metric.key === 'calories'"
          :min="metric.key === 'calories' ? 1 : 0" :step="metric.key === 'calories' ? 1 : 'any'">
      </label>
      <p class="form-message">从今天（{{ dayLabel(today) }}）起生效，直到下次修改。清除目标不影响之前的日期。</p>
      <p v-if="validation || error" class="form-message warning" role="alert">{{ validation || error }}</p>
      <div class="sheet-actions">
        <button v-if="goal !== null" type="button" class="planner-button delete-button" :disabled="busy"
          @click="emit('save', null)">清除全部</button>
        <button type="button" class="planner-button" :disabled="busy" @click="emit('close')">取消</button>
        <button type="submit" class="planner-button primary" :disabled="busy || !prepared || !!validation">
          {{ busy ? '保存中…' : '保存目标' }}
        </button>
      </div>
    </form>
  </MealDialog>
</template>

<style scoped>
.sheet-actions { flex-wrap: wrap; }
</style>
