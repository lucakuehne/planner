<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import CompletenessFlow from '@/components/completeness/CompletenessFlow.vue'
import { topModalDialog } from '@/composables/useModalFocus'

/**
 * «Vervollständigen» als eigene Seite (`/vervollstaendigen`; Handy, wie
 * «Neu erfassen»): ohne Bodenleiste und runden Knopf, oben «‹ Zurück».
 * Rendert in jeder Breite (Tieflink, geteilter Bildschirm am iPad).
 * Zurück ohne Vorgänger in der App führt nach «Aktuell».
 */
const router = useRouter()

function leave(): void {
  const state = window.history.state as { back?: unknown } | null
  if (state?.back) router.back()
  else void router.replace({ name: 'aktuell' })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  if (topModalDialog()) return
  event.preventDefault()
  leave()
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  void nextTick(() =>
    document
      .querySelector<HTMLElement>('[data-completeness-heading]')
      ?.focus({ preventScroll: true }),
  )
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full max-w-2xl flex-col" data-testid="completeness-view">
    <CompletenessFlow surface="page" @close="leave">
      <!-- Ab V2: «Antwort sagen» (siehe CompletenessFlow). -->
      <template v-if="$slots.antwort" #antwort="slotProps">
        <slot name="antwort" v-bind="slotProps" />
      </template>
    </CompletenessFlow>
  </div>
</template>
