<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import CatalogDeleteDialog from './CatalogDeleteDialog.vue'
import { ACTIVITY_TONES, MAX_ITEM_NAME_LENGTH } from '../domain/catalog'
import type {
  ActivityDefinition, ActivityTone, CatalogAction, CatalogChange, CatalogImpact, CatalogKind, HabitDefinition, PlannerCatalog,
} from '../domain/catalog'

const props = defineProps<{
  catalog: PlannerCatalog
  loading: boolean
  error: string
  mutationError: string
  busy: boolean
  getImpact: (kind: CatalogKind, id: string) => Promise<CatalogImpact>
  changeState: (kind: CatalogKind, id: string, action: CatalogAction, expected?: CatalogImpact) => Promise<boolean>
}>()

const emit = defineEmits<{
  save: [change: CatalogChange]
  retry: []
}>()

type Item = ActivityDefinition | HabitDefinition
type Kind = CatalogKind
type Editor = { kind: Kind; id?: string; name: string; tone: ActivityTone; showDuration: boolean }

const sections = computed(() => [
  { kind: 'activity' as const, title: '活动类型', items: props.catalog.activities.filter((item) => !item.archivedAt) },
  { kind: 'habit' as const, title: '打卡项目', items: props.catalog.habits.filter((item) => !item.archivedAt) },
])
const trash = computed(() => [
  ...props.catalog.activities.map((item) => ({ item, kind: 'activity' as const, title: '活动类型' })),
  ...props.catalog.habits.map((item) => ({ item, kind: 'habit' as const, title: '打卡项目' })),
].flatMap((entry) => entry.item.archivedAt ? [{ ...entry, archivedAt: entry.item.archivedAt }] : [])
  .sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt)))
const archivedTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
})
const inTrash = ref(false)
const viewButton = ref<HTMLButtonElement | null>(null)
const target = ref<{ kind: Kind; item: Item } | null>(null)
const targetChanged = computed(() => {
  if (!target.value) return false
  const { kind, item } = target.value
  const current = itemsFor(kind).find((entry) => entry.id === item.id)
  return !current || (current.archivedAt ?? null) !== (item.archivedAt ?? null) || current.name !== item.name
})
const notice = ref('')
const restoreError = ref('')
const editor = ref<Editor | null>(null)
const nameInputs = ref<HTMLInputElement[]>([])
const formError = ref('')
const unavailable = computed(() => props.busy || props.loading || Boolean(props.error))
let opener: HTMLButtonElement | null = null
const pendingSave = ref<{ change: CatalogChange; existing: Set<string> } | null>(null)

function switchView() {
  inTrash.value = !inTrash.value
  notice.value = ''
  restoreError.value = ''
}

function openDelete(kind: Kind, item: Item, event: MouseEvent) {
  opener = event.currentTarget as HTMLButtonElement
  notice.value = ''
  restoreError.value = ''
  target.value = { kind, item }
}

async function closeDelete(action?: 'archive' | 'purge') {
  const name = target.value?.item.name
  if (action) notice.value = action === 'archive' ? `「${name}」已移入回收站。` : `已完全删除「${name}」。`
  target.value = null
  await nextTick()
  const button = opener?.isConnected ? opener : viewButton.value
  button?.focus()
  opener = null
}

async function restore(kind: Kind, item: Item) {
  notice.value = ''
  restoreError.value = ''
  if (await props.changeState(kind, item.id, 'restore')) {
    notice.value = `已恢复「${item.name}」。`
    await nextTick()
    viewButton.value?.focus()
  } else {
    restoreError.value = props.mutationError || '恢复失败，请重试。'
  }
}

function itemsFor(kind: Kind) {
  return kind === 'activity' ? props.catalog.activities : props.catalog.habits
}

async function openEditor(kind: Kind, event: MouseEvent, item?: Item) {
  opener = event.currentTarget as HTMLButtonElement
  formError.value = ''
  notice.value = ''
  editor.value = {
    kind,
    id: item?.id,
    name: item?.name ?? '',
    tone: item && 'tone' in item ? item.tone : 'purple',
    showDuration: item && 'tone' in item ? item.showDuration : false,
  }
  await nextTick()
  nameInputs.value[0]?.focus()
}

async function closeEditor() {
  pendingSave.value = null
  editor.value = null
  await nextTick()
  opener?.focus()
  opener = null
}

function matches(item: Item, change: CatalogChange) {
  return item.name === change.name &&
    (change.kind === 'habit' || ('tone' in item && item.tone === change.tone &&
      item.showDuration === change.showDuration))
}

function save() {
  const current = editor.value
  if (!current || unavailable.value) return
  const name = current.name.trim()
  const length = Array.from(name).length
  if (length < 1 || length > MAX_ITEM_NAME_LENGTH) {
    formError.value = `名称须为 1–${MAX_ITEM_NAME_LENGTH} 个字符。`
    return
  }
  formError.value = ''
  const change: CatalogChange = current.kind === 'activity'
    ? { kind: 'activity', id: current.id, name, tone: current.tone, showDuration: current.showDuration }
    : { kind: 'habit', id: current.id, name }
  const items = itemsFor(change.kind)
  if (items.some((item) => item.id === change.id && matches(item, change))) {
    void closeEditor()
    return
  }
  pendingSave.value = { change, existing: pendingSave.value?.existing ?? new Set(items.map((item) => item.id)) }
  emit('save', change)
}

watch([() => props.catalog.activities, () => props.catalog.habits, () => props.busy], () => {
  if (!pendingSave.value || props.busy || props.mutationError) return
  const { change, existing } = pendingSave.value
  if (itemsFor(change.kind).some((item) =>
    (change.id ? item.id === change.id : !existing.has(item.id)) && matches(item, change),
  )) void closeEditor()
})

watch([() => props.catalog, () => props.busy], () => {
  if (props.busy) return
  if (editor.value?.id && !itemsFor(editor.value.kind).some((item) => item.id === editor.value?.id && !item.archivedAt)) {
    notice.value = '这个项目已删除。'
    void closeEditor()
  }
})
</script>

<template>
  <section class="records-panel" aria-labelledby="catalog-heading">
    <header class="record-heading">
      <div>
        <h2 id="catalog-heading">{{ inTrash ? '回收站' : '项目配置' }}</h2>
        <p v-if="!inTrash" class="catalog-note">改名后，历史记录也会显示新名称。</p>
      </div>
      <button ref="viewButton" type="button" class="planner-button" :disabled="busy || Boolean(editor)" @click="switchView">
        {{ inTrash ? '返回项目配置' : '回收站' }}<span v-if="!inTrash && trash.length">（{{ trash.length }}）</span>
      </button>
    </header>

    <p v-if="loading" class="catalog-note" role="status">正在读取配置…</p>
    <div v-if="error" class="catalog-error">
      <p role="alert">{{ error }}</p>
      <button type="button" class="planner-button" :disabled="busy || loading" @click="emit('retry')">重试</button>
    </div>
    <p v-if="notice" class="catalog-notice" role="status">{{ notice }}</p>
    <p v-if="restoreError" class="catalog-error" role="alert">{{ restoreError }}</p>

    <template v-if="inTrash">
      <p v-if="!trash.length && !loading && !error" class="catalog-note">回收站为空。</p>
      <ul v-else-if="trash.length" class="catalog-list">
        <li v-for="entry in trash" :key="entry.kind + ':' + entry.item.id" class="catalog-item">
          <div class="catalog-item-body">
            <p class="catalog-name">{{ entry.item.name }}</p>
            <p class="catalog-note">
              {{ entry.title }} · <time :datetime="entry.archivedAt">{{ archivedTime.format(new Date(entry.archivedAt)) }}</time> 移入
            </p>
          </div>
          <div class="catalog-actions">
            <button type="button" class="planner-button" :disabled="unavailable" :aria-label="'恢复' + entry.title + ' ' + entry.item.name"
              @click="restore(entry.kind, entry.item)">恢复</button>
            <button type="button" class="planner-button" :disabled="unavailable" :aria-label="'完全删除' + entry.title + ' ' + entry.item.name"
              @click="openDelete(entry.kind, entry.item, $event)">完全删除</button>
          </div>
        </li>
      </ul>
    </template>
    <div v-else class="catalog-sections">
      <section
        v-for="section in sections"
        :key="section.kind"
        class="catalog-section"
        :aria-labelledby="'catalog-section-' + section.kind"
      >
        <header class="catalog-section-heading">
          <h3 :id="'catalog-section-' + section.kind">{{ section.title }}</h3>
          <button
            type="button"
            class="planner-button primary"
            :disabled="unavailable || Boolean(editor)"
            @click="openEditor(section.kind, $event)"
          >新增{{ section.title }}</button>
        </header>

        <form
          v-if="editor && editor.kind === section.kind"
          class="catalog-form"
          :aria-label="(editor.id ? '编辑' : '新增') + section.title"
          :aria-busy="busy"
          @submit.prevent="save"
        >
          <label class="record-field">
            <span>名称</span>
            <input ref="nameInputs" v-model="editor.name" type="text" required :disabled="busy">
          </label>
          <label v-if="editor.kind === 'activity'" class="record-field">
            <span>
              日历颜色
              <span class="catalog-tone-preview" :class="'tone-' + editor.tone" aria-hidden="true"></span>
            </span>
            <select v-model="editor.tone" :disabled="busy">
              <option v-for="(label, tone) in ACTIVITY_TONES" :key="tone" :value="tone">{{ label }}</option>
            </select>
          </label>
          <label v-if="editor.kind === 'activity'" class="duration-option">
            <span>
              <strong id="duration-label">显示时长</strong>
              <span id="duration-help" class="catalog-note">在月历、当天日程和单项记录的安排明细中显示此类活动的时长。</span>
            </span>
            <input v-model="editor.showDuration" type="checkbox" role="switch" :disabled="busy"
              aria-labelledby="duration-label" aria-describedby="duration-help">
          </label>
          <p v-if="formError || (pendingSave && mutationError)" class="catalog-error" role="alert">
            {{ formError || mutationError }}
          </p>
          <div class="catalog-actions">
            <button type="button" class="planner-button" :disabled="busy" @click="closeEditor">取消</button>
            <button type="submit" class="planner-button primary" :disabled="unavailable">
              {{ busy ? '保存中…' : '保存' }}
            </button>
          </div>
        </form>

        <p v-if="!section.items.length && !loading" class="catalog-note">暂无{{ section.title }}。</p>
        <ul v-else class="catalog-list">
          <li v-for="item in section.items" :key="item.id" class="catalog-item">
            <div class="catalog-item-body">
              <p class="catalog-name">
                <span v-if="'tone' in item" class="tone-dot" :class="'tone-' + item.tone" aria-hidden="true"></span>
                {{ item.name }}
              </p>
              <p v-if="'startDate' in item && item.startDate !== '0001-01-01'" class="catalog-note">
                从 <time :datetime="item.startDate">{{ item.startDate }}</time> 起打卡
              </p>
            </div>
            <div class="catalog-actions">
              <button type="button" class="planner-button" :disabled="unavailable || Boolean(editor)"
                :aria-label="'编辑' + section.title + ' ' + item.name" @click="openEditor(section.kind, $event, item)">编辑</button>
              <button type="button" class="planner-button" :disabled="unavailable || Boolean(editor)"
                :aria-label="'删除' + section.title + ' ' + item.name" @click="openDelete(section.kind, item, $event)">删除</button>
            </div>
          </li>
        </ul>
      </section>
    </div>
    <CatalogDeleteDialog v-if="target" :kind="target.kind" :id="target.item.id" :name="target.item.name" :in-trash="inTrash"
      :unavailable="unavailable" :target-changed="targetChanged" :catalog-error="error" :mutation-error="mutationError"
      :get-impact="getImpact" :change-state="changeState"
      @cancel="closeDelete()" @done="closeDelete" />
  </section>
</template>

<style scoped>
.catalog-note {
  color: var(--dp-sub);
  font-size: 12px;
}

.catalog-error {
  color: var(--dp-danger);
}
.catalog-notice {
  padding-block-end: 8px;
  color: var(--dp-accent);
}

.catalog-error button {
  margin-block: 6px;
}

.catalog-sections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 12px;
}

.catalog-section,
.catalog-form {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--dp-line);
  border-radius: 10px;
}

.catalog-section-heading,
.catalog-item,
.catalog-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.catalog-form {
  background: var(--dp-bg);
}

.duration-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-block: 10px;
  border-block: 1px solid var(--dp-line);
  cursor: pointer;
}

.duration-option strong {
  display: block;
  margin-bottom: 2px;
  font-size: 13px;
  font-weight: 620;
}

.duration-option input {
  appearance: none;
  flex: 0 0 35px;
  height: 21px;
  margin: 0;
  padding: 2px;
  border: 1px solid transparent;
  border-radius: 20px;
  background: light-dark(#78867b, #718278);
  cursor: pointer;
}

.duration-option input::after {
  content: '';
  display: block;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: #fff;
}

.duration-option input:checked {
  background: var(--dp-accent);
}

.duration-option input:checked::after {
  transform: translateX(14px);
  background: var(--dp-on-accent);
}

@media (forced-colors: active) {
  .duration-option input { appearance: auto; }
  .duration-option input::after { display: none; }
}

.catalog-actions {
  justify-content: flex-end;
  flex-shrink: 0;
}

.catalog-list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.catalog-item {
  min-width: 0;
  padding-block: 8px;
  border-top: 1px solid var(--dp-line);
}

.catalog-item-body {
  min-width: 0;
  overflow-wrap: anywhere;
}

.catalog-name {
  font-weight: 620;
}

.catalog-name .tone-dot {
  margin-inline-end: 3px;
}

.catalog-tone-preview {
  display: inline-block;
  width: 18px;
  height: 11px;
  margin-inline-start: 4px;
  vertical-align: -1px;
  border-inline-start: 2px solid var(--activity-ink);
  border-radius: 3px;
  background: var(--activity-bg);
}

@media (max-width: 650px) {
  .catalog-sections {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
