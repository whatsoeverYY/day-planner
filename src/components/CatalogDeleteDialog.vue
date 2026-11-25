<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { CatalogImpact, CatalogKind, CatalogAction } from '../domain/catalog'

const props = defineProps<{
  kind: CatalogKind
  id: string
  name: string
  inTrash: boolean
  unavailable: boolean
  targetChanged: boolean
  catalogError: string
  mutationError: string
  getImpact: (kind: CatalogKind, id: string) => Promise<CatalogImpact>
  changeState: (kind: CatalogKind, id: string, action: CatalogAction, expected?: CatalogImpact) => Promise<boolean>
}>()
const emit = defineEmits<{
  cancel: []
  done: [action: 'archive' | 'purge']
}>()

const dialog = ref<HTMLDialogElement | null>(null)
const action = ref<'archive' | 'purge'>(props.inTrash ? 'purge' : 'archive')
const impact = ref<CatalogImpact | null>(null)
const reading = ref(false)
const submitting = ref(false)
const error = ref('')
let previewVersion = 0

async function readImpact() {
  if (reading.value) return
  const version = ++previewVersion
  reading.value = true
  error.value = ''
  impact.value = null
  try {
    const result = await props.getImpact(props.kind, props.id)
    if (version === previewVersion) impact.value = result
  } catch (cause) {
    if (version === previewVersion) error.value = cause instanceof Error ? cause.message : '读取影响范围失败，请重试。'
  } finally {
    if (version === previewVersion) reading.value = false
  }
}

async function confirm() {
  if (!impact.value || submitting.value || props.unavailable || props.targetChanged) return
  submitting.value = true
  try {
    const ok = await props.changeState(props.kind, props.id, action.value, impact.value)
    if (ok) {
      emit('done', action.value)
      return
    }
    error.value = props.mutationError || '请重新核对影响范围后再确认。'
  } finally {
    impact.value = null
    submitting.value = false
  }
}

function cancel() {
  if (!submitting.value) emit('cancel')
}

watch(() => props.catalogError, (message) => {
  if (!message) return
  previewVersion++
  reading.value = false
  impact.value = null
  error.value = '配置读取失败，请关闭后重试。'
})

onMounted(() => {
  dialog.value?.showModal()
  void readImpact()
})
</script>

<template>
  <dialog ref="dialog" class="delete-dialog" aria-labelledby="catalog-delete-title" @cancel.prevent="cancel">
    <form @submit.prevent="confirm">
      <h2 id="catalog-delete-title">{{ inTrash ? '完全删除' : '删除' }}「{{ name }}」</h2>
      <fieldset v-if="!inTrash" :disabled="submitting || targetChanged">
        <legend>删除方式</legend>
        <label>
          <input v-model="action" type="radio" name="delete-mode" value="archive">
          保留历史，移入回收站
        </label>
        <label>
          <input v-model="action" type="radio" name="delete-mode" value="purge">
          完全删除
        </label>
      </fieldset>
      <div class="delete-impact" aria-live="polite" :aria-busy="reading">
        <p v-if="targetChanged && !submitting" role="alert">这个项目已更新，请关闭后重新选择。</p>
        <p v-else-if="reading">正在读取影响范围…</p>
        <template v-else-if="impact">
          <template v-if="kind === 'activity' && action === 'archive'">
            <p>保留 {{ impact.events - impact.futureEvents }} 条已开始的日程。恢复活动类型后可继续排期。</p>
            <p v-if="impact.futureEvents" class="irreversible">
              将永久删除 {{ impact.futureEvents }} 条尚未开始的日程。恢复活动类型时，这些日程无法恢复。
            </p>
            <p v-else>没有尚未开始的日程。</p>
          </template>
          <template v-else-if="kind === 'habit' && action === 'archive'">
            <p>保留 {{ impact.checkins }} 条打卡记录和 {{ impact.challenges }} 个关联挑战。</p>
            <p>移入回收站后停止打卡，未完成的关联挑战将暂停。恢复项目后可继续打卡。</p>
          </template>
          <p v-else-if="kind === 'activity'" class="irreversible">
            将永久删除此活动类型及全部 {{ impact.events }} 条日程，其中 {{ impact.futureEvents }} 条尚未开始。删除后无法恢复。
          </p>
          <p v-else class="irreversible">
            将永久删除此打卡项目、{{ impact.checkins }} 条打卡记录和 {{ impact.challenges }} 个关联挑战。删除后无法恢复。
          </p>
        </template>
        <template v-else-if="error">
          <p class="irreversible" role="alert">{{ error }}</p>
          <button type="button" class="planner-button" :disabled="unavailable" @click="readImpact">重新读取影响范围</button>
        </template>
      </div>
      <div class="dialog-actions">
        <button type="button" autofocus class="planner-button" :disabled="submitting" @click="cancel">取消</button>
        <button
          class="planner-button primary"
          :class="{ destructive: action === 'purge' }"
          type="submit"
          :disabled="unavailable || submitting || targetChanged || !impact"
        >{{ submitting ? '处理中…' : action === 'archive' ? '确认移入回收站' : '确认完全删除' }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.delete-dialog {
  width: min(420px, calc(100% - 32px));
  max-height: calc(100dvh - 32px);
  padding: 20px;
  color: var(--dp-ink);
  background: var(--dp-paper);
  border: 1px solid var(--dp-line);
  border-radius: 13px;
  overflow-wrap: anywhere;
}
.delete-dialog::backdrop { background: var(--dp-overlay); }
.delete-dialog form { display: grid; gap: 14px; }
.delete-dialog fieldset {
  display: grid;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--dp-line);
  border-radius: 8px;
}
.delete-dialog label { display: flex; align-items: center; gap: 7px; }
.delete-dialog input { accent-color: var(--dp-accent); }
.delete-impact { display: grid; justify-items: start; gap: 6px; }
.irreversible { color: var(--dp-danger); }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
#app .planner-button.destructive {
  background: var(--dp-danger);
  border-color: var(--dp-danger);
  color: var(--dp-paper);
}
</style>
