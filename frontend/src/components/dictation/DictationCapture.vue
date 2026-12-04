<script setup lang="ts">
import { DICTATION_MAX_TEXT_CHARS, DICTATION_TEXT_COUNTER_FROM } from '@planner/shared'
import { computed, ref, useId } from 'vue'
import Button from '@/components/ui/Button.vue'
import { injectDictation } from '@/composables/useDictation'
import { showNotice } from '@/composables/useNotices'
import type { DictationSection } from '@/lib/dictation-drafts'
import { QUEUED_SAVED_LINE, queuedStatusText } from '@/lib/dictation-queue'
import {
  ariaShortcut as ariaShortcutOf,
  DEVICE_PLATFORM,
  DICTATION_PLATFORM_HINTS,
  shortcutLabel,
  submitKeyModeOf,
} from '@/lib/dictation-platform'
import { errorAction, showUsage } from '@/lib/dictation-review'
import { isSubmitKey } from '@/lib/quick-capture'
import { useMediaQuery } from '@/composables/useMediaQuery'

/**
 * Das Textfeld des Diktats: gross, mehrzeilig, für die Diktierfunktion des
 * Geräts (Mikrofon der Bildschirmtastatur auf Telefon und Tablet, macOS-Diktat,
 * Windows-Spracheingabe; `docs/spec-diktat-geraete-stufe2.md`, A.2 und A.3).
 * «Aufteilen» schickt den Text los, per Tastatur nach Zeigegerät: nur Touch
 * die Eingabetaste («Senden»), mit Maus oder Trackpad Strg/⌘ + Eingabe (die
 * Eingabetaste macht dort eine neue Zeile). Der Text ist vom ersten Wort an
 * auf dem Gerät gesichert.
 *
 * `compact` ist die Form in der Prüfliste: ein weiteres Diktat
 * («+ Noch etwas diktieren») oder ein Diktat, das neu aufgeteilt wird.
 * Ohne `section` entsteht der Abschnitt mit dem ersten Zeichen. `layout`
 * `dialog` (breites Layout) macht das grosse Feld höher; es füllt den Dialog
 * fester Höhe, ohne automatisches Wachsen, ein langer Text scrollt im Feld.
 *
 * Seit Stufe 2 zeigt derselbe Baustein auch einen wartenden Text (`QUEUED`:
 * nur Lesen, mit «Jetzt versuchen», «Bearbeiten», «Entfernen») und einen,
 * der gerade oder im Hintergrund aufgeteilt wird (`PARSING`).
 */
const props = defineProps<{
  section: DictationSection | null
  compact?: boolean
  /** Ein noch nicht aufgeteilter Text lässt sich entfernen. */
  removable?: boolean
  /** Blatt (Telefon) oder Dialog (breites Layout); Vorgabe `sheet`. */
  layout?: 'sheet' | 'dialog'
}>()
const emit = defineEmits<{ cancel: [] }>()

const dictation = injectDictation()
const id = useId()
const field = ref<HTMLTextAreaElement | null>(null)

const text = computed(() => props.section?.text ?? '')
const length = computed(() => text.value.trim().length)
const tooLong = computed(() => length.value > DICTATION_MAX_TEXT_CHARS)
const parsing = computed(() => props.section?.state === 'PARSING')
const queued = computed(() => props.section?.state === 'QUEUED')
/** Die Oberfläche wartet sichtbar auf genau diesen Text. */
const waiting = computed(
  () =>
    (parsing.value || queued.value) && dictation.awaiting.value.has(props.section?.sectionId ?? ''),
)
const queuedStatus = computed(() =>
  props.section ? queuedStatusText(props.section, { online: dictation.online.value }) : '',
)
const disabledService = computed(() => dictation.status.data.value?.enabled === false)
const canSplit = computed(
  () =>
    props.section !== null &&
    props.section.state === 'DRAFT' &&
    length.value > 0 &&
    !tooLong.value &&
    !disabledService.value,
)
const usage = computed(() => {
  const status = dictation.status.data.value
  return status && status.enabled && showUsage(status)
    ? `Heute ${status.usedToday} von ${status.dailyLimit} Diktaten`
    : null
})
const counter = computed(() =>
  text.value.length >= DICTATION_TEXT_COUNTER_FROM
    ? `${text.value.length.toLocaleString('de-CH')} / ${DICTATION_MAX_TEXT_CHARS.toLocaleString('de-CH')}`
    : null,
)
const action = computed(() =>
  props.section?.lastError ? errorAction(props.section.lastError.code) : null,
)
const placeholder = computed(() =>
  props.compact
    ? '+ Noch etwas diktieren'
    : 'Einfach alles diktieren: Termine, Aufgaben, Einkäufe, Pakete …',
)
const inDialog = computed(() => props.layout === 'dialog')
/**
 * Mindesthöhe des grossen Felds: im Dialog höher, ausser bei wenig Höhe
 * (Telefon quer ist ab 768 px breit und landet im Dialog).
 */
const fieldSize = computed(() => {
  if (props.compact) return null
  return inDialog.value
    ? 'min-h-16 flex-auto [@media(min-height:560px)]:min-h-40'
    : 'min-h-24 flex-auto'
})
/** Wie man auf diesem Gerät diktiert: nur im grossen, leeren Feld. */
const platformHint = computed(() =>
  !props.compact && text.value.length === 0 ? DICTATION_PLATFORM_HINTS[DEVICE_PLATFORM] : null,
)

// Reaktiv: Ein iPad, an das eine Tastatur mit Trackpad angesteckt wird, wechselt.
const coarsePointer = useMediaQuery('(pointer: coarse)')
const finePointer = useMediaQuery('(any-pointer: fine)')
const submitMode = computed(() =>
  submitKeyModeOf({ coarse: coarsePointer.value, anyFine: finePointer.value }),
)
const shortcut = shortcutLabel(DEVICE_PLATFORM)
const ariaShortcut = ariaShortcutOf(DEVICE_PLATFORM)

function onInput(event: Event): void {
  dictation.setText(props.section?.sectionId ?? null, (event.target as HTMLTextAreaElement).value)
}

/**
 * Manche Diktierfunktionen (etwa auf iOS) setzen die letzten Wörter teils
 * erst nach dem Tipp auf «Aufteilen» bzw. «Senden» ein. Deshalb zuerst den Inhalt des Felds
 * übernehmen und erst im nächsten Bild aufteilen.
 */
function takeFieldText(): void {
  const value = field.value?.value
  if (props.section && value !== undefined && value !== text.value) {
    dictation.setText(props.section.sectionId, value)
  }
}

function submit(): void {
  if (!props.section) return
  takeFieldText()
  const sectionId = props.section.sectionId
  requestAnimationFrame(() => {
    takeFieldText()
    if (canSplit.value && props.section?.sectionId === sectionId) void dictation.split(sectionId)
  })
}

/**
 * «Nochmals versuchen» bzw. «Nochmals aufteilen» nach einem Fehler im Feld:
 * neu aufteilen (über die Warteschlange). «Jetzt versuchen» an einem
 * wartenden Text: die Warteschlange sofort anstossen.
 */
function retry(): void {
  if (!props.section) return
  if (props.section.state === 'QUEUED') dictation.tryNow(props.section.sectionId)
  else void dictation.split(props.section.sectionId)
}

/** «Bearbeiten»: zurück ins Feld; ein vielleicht schon bezahltes Ergebnis ginge verloren. */
function edit(): void {
  if (!props.section) return
  if (
    props.section.parseIdSent &&
    !window.confirm(
      'Dieser Text wurde vielleicht schon aufgeteilt. Bearbeitest du ihn, geht dieses Ergebnis verloren, und das neue Aufteilen zählt nochmals zum Tageslimit.',
    )
  ) {
    return
  }
  if (dictation.editQueued(props.section.sectionId) === 'BLOCKED') {
    showNotice(
      'Erst den anderen Text aufteilen',
      'Im Feld steht noch ein Text, der nicht aufgeteilt ist.',
    )
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!isSubmitKey(event, submitMode.value)) return
  event.preventDefault()
  submit()
}

function cancel(): void {
  if (props.section) dictation.stopWaiting(props.section.sectionId)
  emit('cancel')
}

function remove(): void {
  if (!props.section) return
  if (text.value.trim() && !window.confirm('Diesen Text verwerfen?')) return
  dictation.removeSection(props.section.sectionId)
}
</script>

<template>
  <!--
    Als Spalte: Das Textfeld schrumpft, Meldungen und Knöpfe bleiben darunter
    sichtbar, auch wenn die Tastatur das Blatt klein macht (kleines iPhone).
  -->
  <!--
    Im Blatt ein Mindestmass, damit wartende Texte darüber (Stufe 2) Feld und
    «Aufteilen» nicht auf null drücken; der Dialog hat eine feste Höhe, dort
    begrenzt sich die Liste selbst.
  -->
  <div
    :class="
      compact
        ? 'space-y-2'
        : ['flex flex-auto flex-col gap-2 overflow-y-auto', inDialog ? 'min-h-0' : 'min-h-36']
    "
  >
    <template v-if="parsing || queued">
      <p
        class="line-clamp-3 whitespace-pre-line rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground"
      >
        {{ text }}
      </p>
      <div
        v-if="waiting"
        class="flex items-center justify-between gap-3"
        role="status"
        aria-live="polite"
      >
        <span class="flex items-center gap-2 text-sm">
          <span
            class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            aria-hidden="true"
          />
          Wird aufgeteilt …
        </span>
        <Button variant="outline" size="sm" @click="cancel">Abbrechen</Button>
      </div>
      <template v-else-if="queued">
        <div role="status" aria-live="polite">
          <p class="text-sm">{{ queuedStatus }}</p>
          <p class="text-xs text-muted-foreground">{{ QUEUED_SAVED_LINE }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" @click="retry">Jetzt versuchen</Button>
          <Button variant="ghost" size="sm" @click="edit">Bearbeiten</Button>
          <Button v-if="removable" variant="ghost" size="sm" @click="remove">Entfernen</Button>
        </div>
      </template>
      <p v-else class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <span
          class="size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
        Wird im Hintergrund aufgeteilt …
      </p>
    </template>

    <template v-else>
      <label :for="id" class="sr-only">{{ compact ? 'Noch etwas diktieren' : 'Diktat' }}</label>
      <textarea
        :id="id"
        ref="field"
        :value="text"
        :rows="compact ? (text ? 4 : 2) : inDialog ? 10 : 8"
        :enterkeyhint="submitMode === 'ENTER' ? 'send' : 'enter'"
        autocapitalize="sentences"
        :placeholder="placeholder"
        :aria-invalid="tooLong || undefined"
        :aria-describedby="platformHint ? `${id}-hint` : undefined"
        class="block w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-base placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :class="[tooLong && 'border-destructive', fieldSize]"
        @input="onInput"
        @keydown="onKeydown"
      />

      <!--
        Wie man auf diesem Gerät diktiert; anstelle der Zähler-Zeile, solange
        das Feld leer ist. Der Stand des Tageslimits bleibt darunter sichtbar.
      -->
      <template v-if="platformHint">
        <p :id="`${id}-hint`" class="shrink-0 text-xs text-muted-foreground">
          {{ platformHint }}
        </p>
        <p v-if="usage" class="shrink-0 text-xs text-muted-foreground">{{ usage }}</p>
      </template>
      <!-- Vorgelesen wird nur das Überschreiten, nicht jedes Zeichen. -->
      <div
        v-else-if="counter || usage"
        class="flex shrink-0 justify-between gap-2 text-xs text-muted-foreground"
      >
        <span>{{ usage }}</span>
        <span :class="tooLong && 'font-medium text-destructive'">{{ counter }}</span>
      </div>
      <p v-if="tooLong" class="shrink-0 text-sm text-destructive" role="alert">
        Bitte in zwei Diktate aufteilen
      </p>
      <p v-else-if="disabledService && section" class="shrink-0 text-sm text-muted-foreground">
        Die Diktat-Erfassung ist nicht eingerichtet. Dein Text bleibt gespeichert.
      </p>

      <div v-if="section?.lastError" class="shrink-0 space-y-2" role="alert">
        <p class="text-sm text-destructive">{{ section.lastError.message }}</p>
        <Button v-if="action === 'RETRY'" variant="outline" size="sm" @click="retry">
          Nochmals versuchen
        </Button>
        <Button v-else-if="action === 'REPARSE'" variant="outline" size="sm" @click="retry">
          Nochmals aufteilen
        </Button>
      </div>

      <div v-if="!compact || section" class="flex shrink-0 items-center gap-2">
        <Button v-if="removable && section" variant="ghost" @click="remove">Entfernen</Button>
        <Button
          class="flex-1"
          :disabled="!canSplit"
          :aria-keyshortcuts="submitMode === 'MOD_ENTER' ? ariaShortcut : undefined"
          @click="submit"
        >
          Aufteilen
        </Button>
        <!-- Mit Hardware-Tastatur macht Eingabe eine Zeile; das Kürzel steht daneben. -->
        <kbd
          v-if="submitMode === 'MOD_ENTER'"
          class="shrink-0 whitespace-nowrap rounded border bg-muted px-1.5 py-0.5 font-sans text-xs text-muted-foreground"
          aria-hidden="true"
        >
          {{ shortcut }}
        </kbd>
      </div>
    </template>
  </div>
</template>
