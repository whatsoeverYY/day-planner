<script setup lang="ts">
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown } from '@lucide/vue'
import { computed, ref, useId } from 'vue'
import { NUTRITION_METRICS, type FoodSort } from '../domain/meals'

const sort = defineModel<FoodSort | null>({ required: true })
const menuId = useId()
const supportsPopover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype
const menu = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const directions = [
  { direction: 'asc', label: '低到高', icon: ArrowUp },
  { direction: 'desc', label: '高到低', icon: ArrowDown },
] as const
const metric = computed(() => NUTRITION_METRICS.find(item => item.key === sort.value?.key))
const order = computed(() => directions.find(item => item.direction === sort.value?.direction))

function choose(value: FoodSort | null) {
  sort.value = value
  menu.value?.hidePopover()
  trigger.value?.focus({ preventScroll: true })
}
</script>

<template>
  <div v-if="supportsPopover" class="food-sort">
    <button ref="trigger" type="button" class="planner-button sort-trigger" :class="{ active: sort }"
      :popovertarget="menuId" :aria-label="sort ? '排序，当前按' + metric?.label + '从' + order?.label : '排序，当前为默认排序'">
      <component :is="order?.icon ?? ArrowUpDown" aria-hidden="true" />
      {{ metric?.label ?? '排序' }}
      <ChevronDown class="caret" aria-hidden="true" />
    </button>
    <div :id="menuId" ref="menu" popover="auto" class="sort-options" role="group" aria-label="排序方式">
      <header>
        <h3>排序方式</h3>
        <button type="button" class="planner-button" :aria-pressed="!sort" @click="choose(null)">默认排序</button>
      </header>
      <div v-for="{ key, label } in NUTRITION_METRICS" :key="key" class="sort-row">
        <span>{{ label }}</span>
        <button v-for="item in directions" :key="item.direction" type="button" class="planner-button"
          :aria-label="label + '从' + item.label" :aria-pressed="sort?.key === key && sort.direction === item.direction"
          @click="choose({ key, direction: item.direction })">
          <component :is="item.icon" aria-hidden="true" />{{ item.label }}
        </button>
      </div>
    </div>
  </div>
  <div v-else class="food-sort">
    <label class="record-field">
      <select v-model="sort" aria-label="排序方式">
        <option :value="null">默认排序</option>
        <template v-for="{ key, label } in NUTRITION_METRICS" :key="key">
          <option v-for="{ direction, label: orderLabel } in directions" :key="direction" :value="{ key, direction }">
            {{ label }}从{{ orderLabel }}
          </option>
        </template>
      </select>
    </label>
  </div>
</template>

<style scoped>
.food-sort { display: none; }
@media (max-width: 760px) {
  .food-sort { display: block; }
}
#app .sort-trigger {
  width: 100%;
  min-width: 96px;
  min-height: 36px;
  padding-inline: 7px;
  font-size: 13px;
}
#app .sort-trigger.active, #app .sort-options [aria-pressed=true] {
  color: var(--dp-accent);
  background: var(--dp-select);
  border-color: color-mix(in srgb, var(--dp-accent) 35%, var(--dp-line));
  font-weight: 620;
}
.food-sort:has(:popover-open) .caret { transform: rotate(180deg); }
.sort-options {
  width: min(282px, calc(100vw - 48px));
  max-height: calc(100dvh - 24px);
  padding: 10px 12px 12px;
  border: 1px solid var(--dp-line);
  border-radius: 12px;
  color: var(--dp-ink);
  background: var(--dp-paper);
  box-shadow: 0 6px 24px var(--dp-shadow);
  font-size: 13px;
}
/* Use the centered popover when neither side of the trigger can fit the menu. */
@media (min-height: 520px) {
  @supports (anchor-name: --food-sort) and (position-try-fallbacks: flip-block) {
    .sort-trigger { anchor-name: --food-sort; }
    .sort-options {
      position-anchor: --food-sort;
      inset: anchor(bottom) anchor(right) auto auto;
      margin: 6px 0;
      position-try-fallbacks: flip-block;
    }
  }
}
.sort-options header, .sort-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sort-options header {
  justify-content: space-between;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--dp-line);
}
.sort-row { margin-top: 6px; }
.sort-row span { flex: 1; }
#app .sort-options button { font-size: 13px; padding-inline: 9px; }
#app .sort-options button:not([aria-pressed=true]) { border-color: transparent; }
#app .sort-options header button { color: var(--dp-accent); }
#app .sort-row button:not(:hover, [aria-pressed=true]) { background: var(--dp-bg); }
@media (pointer: coarse) {
  #app .food-sort button { min-height: 44px; }
}
</style>
