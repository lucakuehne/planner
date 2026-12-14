<script setup lang="ts">
import { Bell, RefreshCw, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useAppUpdate } from '@/composables/useAppUpdate'
import { useNotices } from '@/composables/useNotices'

/**
 * Die kurzen Einblendungen — Erinnerungen, Briefing, Hinweise aus Regeln.
 * Unten rechts, stapelbar; auf dem Telefon oben, damit sie weder die
 * Bodenleiste noch den Plus-Knopf verdecken. Auf einer Vollseite
 * (`meta.vollseite`, «Neu erfassen») fehlt die Telefon-Kopfzeile; dort
 * stehen sie unter dem klebenden Kopf der Seite (Zurück und Umschalter),
 * nicht über den Reitern.
 *
 * Dazu, ohne Ablauf, «Neue Version verfügbar» (`useAppUpdate`): bleibt
 * stehen, bis «Neu laden» oder «Später» gewählt wird.
 */
const { notices, dismiss, runAction, hold, release } = useNotices()
const { updateReady, reload, later } = useAppUpdate()
const reloading = ref(false)
const route = useRoute()
const phoneTop = computed(() =>
  route.meta.vollseite ? 'max-md:top-[calc(6.5rem+env(safe-area-inset-top))]' : 'max-md:top-14',
)

async function reloadApp(): Promise<void> {
  if (reloading.value) return
  reloading.value = true
  await reload()
}
</script>

<template>
  <div
    class="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 max-md:bottom-auto max-md:left-4 max-md:w-auto"
    :class="phoneTop"
    aria-live="polite"
    data-notice-region
  >
    <div
      v-if="updateReady"
      class="pointer-events-auto flex gap-3 rounded-lg border bg-card p-3 shadow-lg"
      role="status"
      data-testid="app-update"
    >
      <RefreshCw class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium">Neue Version verfügbar</p>
        <p class="text-sm text-muted-foreground">
          Neu laden übernimmt sie. Ungespeicherte Eingaben in offenen Fenstern gehen dabei verloren.
        </p>
        <div class="mt-1 flex gap-4">
          <button
            type="button"
            class="text-sm font-medium text-primary hover:underline disabled:opacity-50"
            :disabled="reloading"
            @click="reloadApp"
          >
            Neu laden
          </button>
          <button
            type="button"
            class="text-sm text-muted-foreground hover:text-foreground"
            @click="later"
          >
            Später
          </button>
        </div>
      </div>
    </div>
    <div
      v-for="notice in notices"
      :key="notice.id"
      class="pointer-events-auto flex gap-3 rounded-lg border bg-card p-3 shadow-lg"
      role="status"
      data-testid="notice"
      @mouseenter="hold(notice.id)"
      @mouseleave="release(notice.id)"
      @focusin="hold(notice.id)"
      @focusout="release(notice.id)"
    >
      <Bell class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <p class="text-xs text-muted-foreground">{{ notice.title }}</p>
        <p class="text-sm">{{ notice.body }}</p>
        <button
          v-if="notice.action"
          type="button"
          class="mt-1 text-sm font-medium text-primary hover:underline"
          data-testid="notice-action"
          @click="runAction(notice)"
        >
          {{ notice.action.label }}
        </button>
      </div>
      <button
        type="button"
        class="self-start text-muted-foreground hover:text-foreground"
        aria-label="Hinweis schliessen"
        @click="dismiss(notice.id)"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
