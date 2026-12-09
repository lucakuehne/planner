<script setup lang="ts">
import type { EventPrefill, PendingConfirmationDto } from '@planner/shared'
import { useQueryClient } from '@tanstack/vue-query'
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { fetchPending, useReleasePending } from '@/api/queries'
import { qk } from '@/api/queryKeys'
import EventDialog from '@/components/event/EventDialog.vue'
import { usePendingOffers } from '@/composables/usePendingOffers'
import { isOpenDialog } from '@/lib/focus-trap'

/**
 * Öffnet einen Termin-Vorschlag, den der Server diesem Tab vorlegt.
 *
 * Hängt in der `AppShell`: ein Vorschlag kann auf jeder Seite eintreffen.
 * Der Dialog ist derselbe `EventDialog` wie beim Kalenderklick — mit
 * Vorbefüllung und dem Vorschlag, den das Speichern abschliesst.
 *
 * **Kein Dialog mitten in einer Eingabe.** Ist schon einer offen, geht der
 * Vorschlag zurück in die Liste — dort zeigt ihn das Abzeichen. Ein Dialog,
 * der einem beim Tippen aufgeht, wird beim ersten Mal als Fehler erlebt.
 */
const offers = usePendingOffers()
const release = useReleasePending()
const queryClient = useQueryClient()
const route = useRoute()

const current = ref<PendingConfirmationDto | null>(null)
/**
 * Eigenes Objekt, einmal beim Öffnen gesetzt. Ein `{ ...prefill }` im
 * Template entstünde bei jedem Neuzeichnen neu — der Dialog hielte das für
 * eine neue Vorbelegung und setzte das Formular mitten in der Eingabe zurück.
 */
const prefill = ref<EventPrefill | null>(null)
const open = ref(false)
let saved = false
/**
 * Synchrone Sperre für die Zeit, in der ein Vorschlag geladen wird.
 *
 * `open` wird erst nach dem Laden gesetzt. Kommt währenddessen ein zweiter
 * Vorschlag an, liefe `next()` ein zweites Mal durch, beide setzten den
 * Dialog, und der zuerst geladene verschwände — angeboten, nie gezeigt, nie
 * freigegeben.
 */
let busy = false

watch(
  () => offers.queue.value.length,
  () => void next(),
)

/**
 * Belegt: ein offener Dialog (geschlossen gerenderte, `inert` oder
 * verborgen, zählen nicht) oder die Seite «Neu erfassen» (`/erfassen`), die
 * kein Dialog ist, auf der man aber genauso mitten in einer Eingabe steckt.
 */
function anyDialogOpen(): boolean {
  if (route.name === 'erfassen') return true
  return Array.from(document.querySelectorAll('[role="dialog"]')).some(isOpenDialog)
}

async function next(): Promise<void> {
  if (open.value || busy) return
  busy = true
  try {
    for (;;) {
      const id = offers.take()
      if (!id) return

      if (anyDialogOpen()) {
        await release.mutateAsync(id).catch(() => undefined)
        continue
      }
      let loaded: PendingConfirmationDto
      try {
        loaded = await fetchPending(id)
      } catch {
        // Nicht ladbar (inzwischen erledigt oder gelöscht): zurückgeben,
        // damit er nicht als „angeboten" hängen bleibt, und weiter.
        await release.mutateAsync(id).catch(() => undefined)
        continue
      }
      // Während des Ladens kann ein Dialog aufgegangen sein: nicht darüber legen.
      if (anyDialogOpen()) {
        await release.mutateAsync(id).catch(() => undefined)
        continue
      }
      current.value = loaded
      // Ein neues Objekt, nie eine Mutation: der Dialog beobachtet die Identität.
      prefill.value = { ...loaded.prefill }
      saved = false
      open.value = true
      return
    }
  } finally {
    busy = false
  }
}

function onSaved(): void {
  saved = true
  void queryClient.invalidateQueries({ queryKey: qk.pending.all })
}

async function onClose(): Promise<void> {
  open.value = false
  const pending = current.value
  current.value = null
  // Abbrechen heisst „nicht jetzt", nicht „nie".
  if (pending && !saved) await release.mutateAsync(pending.id).catch(() => undefined)
  void next()
}
</script>

<template>
  <EventDialog
    v-if="current"
    :open="open"
    :prefill="prefill"
    :pending-confirmation-id="current.id"
    :suggested-by="current.ruleName"
    unasked
    @saved="onSaved"
    @close="onClose"
  />
</template>
