<script setup lang="ts">
import { ChevronRight, Utensils } from '@lucide/vue'
import { nextTick, onMounted, ref, watch } from 'vue'

const props = defineProps<{ dayView: boolean; summary: string }>()
const showingMeals = defineModel<boolean>({ required: true })
const viewport = ref<HTMLElement | null>(null)

function disableLeavingPage(page: Element) {
  page.setAttribute('inert', '')
}

function focusPage() {
  viewport.value?.querySelector<HTMLButtonElement>(':scope > :not([inert]) [data-page-toggle]')?.focus({ preventScroll: true })
}

onMounted(() => {
  // Returning from the food list remounts the calendar with the diary already open.
  if (!showingMeals.value) return
  focusPage()
  viewport.value?.scrollIntoView({ block: 'nearest' })
})

watch([showingMeals, () => props.dayView], async ([show, dayView], [previous, wasDayView], onCleanup) => {
  const host = viewport.value
  // A change of calendar layout should keep focus on the selected navigation tab.
  if (!host || dayView !== wasDayView || show === previous) return
  const from = host.getBoundingClientRect().height
  await nextTick()
  if (host !== viewport.value || show !== showingMeals.value) return
  const to = host.getBoundingClientRect().height
  if (from !== to && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const animation = host.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: 260, easing: 'ease' })
    onCleanup(() => animation.cancel())
  }
  focusPage()
})

let start: Touch | null = null
function startSwipe(event: TouchEvent) {
  start = event.touches.length === 1 ? event.touches[0] : null
}

function endSwipe(event: TouchEvent) {
  const origin = start
  start = null
  if (!origin || event.touches.length) return
  const end = event.changedTouches[0]
  const dx = end.clientX - origin.clientX
  const dy = end.clientY - origin.clientY
  if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.7) showingMeals.value = dx < 0
}
</script>

<template>
  <div ref="viewport" class="day-pages" @keydown.esc="showingMeals = false"
    @touchstart.passive="startSwipe" @touchend.passive="endSwipe" @touchcancel="start = null">
    <Transition :name="showingMeals ? 'to-meals' : 'to-day'" @before-leave="disableLeavingPage">
      <div v-if="showingMeals" key="meals"><slot name="meals" /></div>
      <div v-else key="schedule" :class="{ 'day-split': dayView }">
        <button v-if="!dayView" type="button" data-page-toggle class="planner-button meal-link" @click="showingMeals = true">
          <Utensils :size="15" aria-hidden="true" />查看饮食
          <span>{{ summary }}</span><ChevronRight :size="15" aria-hidden="true" />
        </button>
        <slot />
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.day-pages {
  position: relative;
  overflow: clip;
  overflow-clip-margin: 4px;
  touch-action: pan-y pinch-zoom;
}

.day-split {
  display: grid;
  grid-template-columns: minmax(0, 1.28fr) minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  gap: 12px;
}

@container day-panel (max-width: 660px) {
  .day-split { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto auto; gap: 10px; }
}

#app .meal-link {
  width: 100%;
  min-height: 40px;
  margin-bottom: 14px;
  gap: 6px;
  padding-inline: 9px;
  border: 0;
  background: var(--dp-select);
  color: var(--dp-accent);
  font-size: 13px;
  font-weight: 600;
}

#app .meal-link:hover { filter: brightness(.96); }
.meal-link span { margin-inline-start: auto; font-size: 12px; font-weight: 400; white-space: normal; overflow-wrap: anywhere; }
.to-meals-leave-active, .to-day-leave-active { position: absolute; inset: 0 0 auto; }
.to-meals-enter-from, .to-day-leave-to { transform: translateX(calc(100% + 12px)); }
.to-day-enter-from, .to-meals-leave-to { transform: translateX(calc(-100% - 12px)); }

@media (prefers-reduced-motion: no-preference) {
  .to-meals-enter-active, .to-day-enter-active, .to-meals-leave-active, .to-day-leave-active {
    transition: transform 260ms ease;
  }
}

@media (pointer: coarse) {
  #app .meal-link { min-height: 44px; }
}
</style>
