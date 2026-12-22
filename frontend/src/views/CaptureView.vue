<script setup lang="ts">
import { ChevronLeft } from 'lucide-vue-next'
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import EntrySurface from '@/components/entry/EntrySurface.vue'
import { claimKeyboard, keyboardPrimed } from '@/composables/useKeyboardHandoff'
import { finePointer, topModalDialog } from '@/composables/useModalFocus'
import { entryFromQuery } from '@/lib/new-entry'

/**
 * Die Seite «Neu erfassen» (`/erfassen`; `docs/spec-erfassen.md`, 3.2, 11
 * und 13). Auf dem Handy führt der runde Knopf hierher; sie rendert aber in
 * jeder Breite (ein iPad im geteilten Bildschirm verlöre sonst die Eingabe).
 *
 * Eine normale, selbst scrollende Seite ohne Bodenleiste, runden Knopf und
 * Telefon-Kopfzeile der Shell (`meta.vollseite`): Nichts ist `fixed`, also
 * rutscht auch nichts. Oben klebt die eigene Leiste mit «‹ Zurück», der
 * Überschrift und dem Umschalter.
 *
 * **Zurück** (Knopf, Escape, Android- und Browser-Zurück, Wischgeste)
 * verlässt die Seite wie «Abbrechen»; nach dem Anlegen geht es ebenso zurück
 * zur vorherigen Ansicht, die Meldung erscheint dort. Ohne Vorgänger in der
 * App (Tieflink, neuer Tab) führt Zurück nach «Aktuell».
 *
 * Die Adresse trägt Art, Tag-Filter und Kalenderanker (`?art=`, `?tag=`,
 * `?datum=`); `?karte=` (offene Details) gilt nur bis zum Neuladen. Ohne
 * (gültige) Art beginnt die Seite mit dem Diktat; `?art=manuell` zeigt die
 * Auswahl unter «Manuell», `?art=termin` usw. gleich das Formular.
 *
 * Während des Speicherns bleibt die Seite stehen (Knopf und Escape tun
 * nichts, Browser-Zurück wird abgewiesen): Sonst verschwände sie, bevor
 * «angelegt» oder ein Fehler gemeldet werden kann.
 */
const route = useRoute()
const router = useRouter()

const fromQuery = entryFromQuery(route.query)
const initialKind = fromQuery.kind ?? 'dictation'
const context = fromQuery.context

const heading = ref<HTMLElement | null>(null)
const surface = ref<InstanceType<typeof EntrySurface> | null>(null)

function busy(): boolean {
  return surface.value?.busy() ?? false
}

/**
 * Nach dem Verlassen geht der Fokus auf den runden Knopf (bzw. «+ Neu»),
 * damit ein Bildschirmleser nicht wieder oben beginnt. Nur, wenn er sonst
 * auf `body` läge; ohne Scrollen.
 */
function returnFocusAfterLeave(): void {
  const stop = router.afterEach((to, _from, failure) => {
    stop()
    if (failure || to.name === 'erfassen') return
    void nextTick(() =>
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active && active !== document.body) return
        const target = ['capture-button', 'new-entry']
          .map((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`))
          .find((element) => element && element.getClientRects().length > 0)
        target?.focus({ preventScroll: true })
      }),
    )
  })
}

/** Abbrechen (Knopf, Escape): nie während des Speicherns. */
function leave(): void {
  if (!busy()) goBack()
}

/**
 * Selbst ausgelöstes Verlassen: Die Wache unten lässt es durch. Nach dem
 * Anlegen kann `busy` noch einen Augenblick gelten (der Zustand der Mutation
 * kommt gebündelt nach), die Seite muss trotzdem gehen.
 */
let leaving = false

/** Zurück zur vorherigen Ansicht; ohne Vorgänger nach «Aktuell». */
function goBack(): void {
  leaving = true
  returnFocusAfterLeave()
  const state = window.history.state as { back?: unknown } | null
  if (state?.back) router.back()
  else void router.replace({ name: 'aktuell' })
}

// Browser- und Android-Zurück während des Speicherns abweisen (`?karte=` bleibt frei).
onBeforeRouteLeave(() => leaving || !busy())

/**
 * Erster Fokus: Hält der Stellvertreter die Tastatur, geht sie ins Feld;
 * mit feinem Zeiger ebenso. Sonst auf die Überschrift (Bildschirmleser sagen
 * die Seite an, und keine Tastatur geht auf).
 */
async function focusInitial(): Promise<void> {
  await nextTick()
  const target = surface.value?.focusTarget() ?? null
  if (keyboardPrimed()) {
    claimKeyboard(target)
    if (target) return
  } else if (target && finePointer()) {
    target.focus({ preventScroll: true })
    return
  }
  heading.value?.focus({ preventScroll: true })
}

/** Escape verlässt die Seite, aber nur ohne Fenster darüber und nie während einer Komposition. */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  if (topModalDialog()) return
  event.preventDefault()
  leave()
}

onMounted(() => {
  // Eine Karte lebt nur im Gerätespeicher: Nach einem Neuladen öffnet sich nichts von selbst.
  if (route.query.karte !== undefined) {
    const { karte: _karte, ...rest } = route.query
    void router.replace({ query: rest })
  }
  document.addEventListener('keydown', onDocumentKeydown)
  void focusInitial()
})
onBeforeUnmount(() => document.removeEventListener('keydown', onDocumentKeydown))
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full max-w-2xl flex-col" data-testid="capture-view">
    <EntrySurface
      ref="surface"
      surface="page"
      sticky-head
      :initial-kind="initialKind"
      :context="context"
      @close="leave"
      @done="goBack"
    >
      <template #vorne>
        <div class="flex items-center gap-1 px-1 py-1">
          <button
            type="button"
            class="flex h-11 items-center gap-1 rounded-md pl-1 pr-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="capture-back"
            @click="leave"
          >
            <ChevronLeft class="size-5" aria-hidden="true" />
            Zurück
          </button>
          <h1
            ref="heading"
            tabindex="-1"
            class="truncate text-lg font-semibold tracking-tight focus:outline-none"
          >
            Neu erfassen
          </h1>
        </div>
      </template>
    </EntrySurface>
  </div>
</template>
