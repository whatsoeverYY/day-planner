<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ title: string; busy: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()

function close() {
  if (!props.busy) emit('close')
}

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="event-sheet" :aria-label="title" :aria-busy="busy" @cancel.prevent="close">
    <header class="sheet-heading">
      <h2>{{ title }}</h2>
      <button type="button" class="planner-button icon-button" aria-label="关闭" :disabled="busy" @click="close">×</button>
    </header>
    <slot />
  </dialog>
</template>

<style scoped>
dialog {
  margin: auto;
  max-height: calc(100dvh - 20px);
  overflow: auto;
  overscroll-behavior: contain;
  color: var(--dp-ink);
}

dialog::backdrop { background: var(--dp-overlay); }

#app .sheet-heading { align-items: center; }
</style>
