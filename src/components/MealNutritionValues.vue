<script setup lang="ts">
import { computed, ref, useId, watchEffect } from 'vue'
import { NUTRITION_METRICS, mealNutritionLabels, type MealEntry } from '../domain/meals'

const props = defineProps<{ entries: MealEntry[] } & (
  | { inline: true; name?: never }
  | { inline?: false; name: string }
)>()
const values = computed(() => mealNutritionLabels(props.entries))
const hint = NUTRITION_METRICS.map(metric => metric.label).join(' / ')
const description = computed(() => NUTRITION_METRICS.map(({ label }, index) => {
  const value = values.value[index]
  return label + (value === '—' ? '未填' : value)
}).join('，'))

const trigger = ref<HTMLElement>()
const tooltipId = useId()
const visible = ref(false)
const below = ref(false)

function showHint() {
  if (!trigger.value) return
  below.value = trigger.value.getBoundingClientRect().top < 42
  visible.value = true
}

function hideHint() {
  visible.value = false
}

function toggleHint() {
  if (visible.value) hideHint()
  else showHint()
}

function dismissOutside(event: Event) {
  if (!trigger.value?.contains(event.target as Node)) hideHint()
}

function dismissOnEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  hideHint()
}

// A tap may not give a button focus on mobile. Listen only while its hint is open.
watchEffect(onCleanup => {
  if (!visible.value) return
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  document.addEventListener('pointerdown', dismissOutside, options)
  document.addEventListener('focusin', dismissOutside, options)
  document.addEventListener('pointerover', dismissOutside, options)
  document.addEventListener('keydown', dismissOnEscape, options)
  document.addEventListener('scroll', hideHint, options)
  onCleanup(() => controller.abort())
})
</script>

<template>
  <span class="nutrition-values">
    <component :is="inline ? 'span' : 'button'" ref="trigger" :type="inline ? undefined : 'button'"
      class="meal-nutrition" :role="inline ? 'img' : undefined"
      :aria-label="inline ? description : name + '，' + description" :aria-describedby="visible ? tooltipId : undefined"
      @pointerenter="$event.pointerType === 'mouse' && showHint()"
      @pointerleave="$event.pointerType === 'mouse' && hideHint()"
      @focus="trigger?.matches(':focus-visible') && showHint()" @blur="hideHint"
      :onClick="inline ? undefined : toggleHint">
      <template v-for="(value, index) in values" :key="index">
        <span v-if="index" class="separator"> / </span><span>{{ value }}</span>
      </template>
    </component>
    <span v-if="visible" :id="tooltipId" role="tooltip" :class="{ below }">{{ hint }}</span>
  </span>
</template>

<style scoped>
.nutrition-values {
  position: relative;
  max-width: 100%;
  min-width: 0;
  margin-inline-start: auto;
  text-align: end;
}

#app .meal-nutrition {
  max-width: 100%;
  min-height: 30px;
  padding: 3px 4px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  font-weight: inherit;
  font-variant-numeric: tabular-nums;
  text-align: end;
  overflow-wrap: anywhere;
  word-break: keep-all;
}

.separator { color: color-mix(in srgb, var(--dp-sub) 55%, var(--dp-paper)); font-weight: 400; }
#app .meal-nutrition[aria-describedby] { background: var(--dp-select); color: var(--dp-accent); }
[role=tooltip] {
  position: absolute;
  z-index: 2;
  inset-inline-end: 0;
  bottom: calc(100% + 4px);
  padding: 5px 10px;
  border-radius: 7px;
  background: var(--dp-ink);
  color: var(--dp-paper);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  pointer-events: none;
}
[role=tooltip].below { top: calc(100% + 4px); bottom: auto; }

@container (max-width: 460px) {
  #app .meal-nutrition { font-size: 12px; }
}
@media (pointer: coarse) {
  #app .meal-nutrition { min-height: 44px; }
}
</style>
