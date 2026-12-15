<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import CompletenessFlow from '@/components/completeness/CompletenessFlow.vue'
import type { CompletenessRequest } from '@/composables/useCompleteness'
import { topModalDialog, useModalFocus } from '@/composables/useModalFocus'

/**
 * «Vervollständigen» am Computer und Tablet, ab `md`: ein Fenster in der
 * Mitte wie «Neu erfassen» (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 7.8). Escape und ein Klick daneben schliessen, aber nur, wenn kein anderes
 * Fenster (das volle Formular eines Eintrags) darüber liegt.
 */
const props = defineProps<{ request: CompletenessRequest }>()
const emit = defineEmits<{ close: [] }>()

const panel = ref<HTMLElement | null>(null)
const flow = ref<InstanceType<typeof CompletenessFlow> | null>(null)
let pressedOnBackdrop = false

useModalFocus(panel, {
  initialFocus: (root) => root.querySelector<HTMLElement>('[data-completeness-heading]'),
  returnFallback: () => (props.request.returnTo?.isConnected ? props.request.returnTo : null),
})

function close(): void {
  if (flow.value?.busy()) return
  emit('close')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  const top = topModalDialog()
  if (top && top !== panel.value) return
  event.preventDefault()
  close()
}

function onBackdropPointerDown(event: PointerEvent): void {
  pressedOnBackdrop = event.target === event.currentTarget
}
function onBackdropClick(event: MouseEvent): void {
  if (event.target === event.currentTarget && pressedOnBackdrop) close()
  pressedOnBackdrop = false
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    @pointerdown="onBackdropPointerDown"
    @click="onBackdropClick"
  >
    <div
      ref="panel"
      class="flex h-[min(40rem,85dvh)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-card shadow-lg focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-label="Vervollständigen"
      tabindex="-1"
      data-testid="completeness-dialog"
    >
      <CompletenessFlow ref="flow" surface="dialog" @close="close">
        <!-- Ab V2: «Antwort sagen» (siehe CompletenessFlow). -->
        <template v-if="$slots.antwort" #antwort="slotProps">
          <slot name="antwort" v-bind="slotProps" />
        </template>
      </CompletenessFlow>
    </div>
  </div>
</template>
