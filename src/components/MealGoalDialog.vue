<script setup lang="ts">
import { computed, ref } from 'vue'
import { validateGoal } from '../domain/meals'
import MealDialog from './MealDialog.vue'

const props = defineProps<{ goal: number | null; busy: boolean; error: string }>()
const emit = defineEmits<{ save: [goal: number | null]; close: [] }>()
const value = ref<number | ''>(props.goal ?? '')
const validation = computed(() => value.value === '' ? '' : validateGoal(value.value))

function save() {
  if (value.value !== '' && !validation.value && !props.busy) emit('save', value.value)
}
</script>

<template>
  <MealDialog title="每日热量目标" :busy="busy" @close="emit('close')">
    <form @submit.prevent="save">
      <label class="form-group">
        <span>目标热量（kcal）</span>
        <input v-model.number="value" type="number" inputmode="numeric" min="1" step="1" required autofocus :disabled="busy">
      </label>
      <p class="form-message">所有日期都使用这个目标计算剩余热量。</p>
      <p v-if="validation || error" class="form-message warning" role="alert">{{ validation || error }}</p>
      <div class="sheet-actions">
        <button v-if="goal !== null" type="button" class="planner-button delete-button" :disabled="busy"
          @click="emit('save', null)">清除目标</button>
        <button type="button" class="planner-button" :disabled="busy" @click="emit('close')">取消</button>
        <button type="submit" class="planner-button primary" :disabled="busy || value === '' || !!validation">
          {{ busy ? '保存中…' : '保存目标' }}
        </button>
      </div>
    </form>
  </MealDialog>
</template>
