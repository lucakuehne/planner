<script setup lang="ts">
import type { TaskBlockerDto } from '@planner/shared'
import { useUpdateDependency } from '@/api/queries'
import WaitField from '@/components/task/WaitField.vue'

/**
 * «Wartezeit nach «Waschen»»: wie lange nach diesem Vorgänger die Aufgabe
 * bereit ist (`docs/entwurf-mehrteilige-aufgaben.md`, 7.1 und 18). Dasselbe
 * Feld bei den Schritten und unter «Blockiert von».
 */
const props = defineProps<{
  taskId: string
  blocker: TaskBlockerDto
  disabled?: boolean
  short?: boolean
}>()

/** Damit eine Rückfrage mit der alten Uhrzeit verschwindet. */
const emit = defineEmits<{ saved: [] }>()

const update = useUpdateDependency()

async function save(waitMinutes: number | null): Promise<void> {
  await update.mutateAsync({ id: props.taskId, blockedByTaskId: props.blocker.id, waitMinutes })
  emit('saved')
}
</script>

<template>
  <WaitField
    :label="`Wartezeit nach «${blocker.title}»`"
    :minutes="blocker.waitMinutes"
    :short="short"
    :disabled="disabled"
    :save="save"
  />
</template>
