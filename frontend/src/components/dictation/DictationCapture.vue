<script setup lang="ts">
import { DICTATION_MAX_TEXT_CHARS, DICTATION_TEXT_COUNTER_FROM } from '@planner/shared'
import { computed, nextTick, ref, useId, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import { injectDictation } from '@/composables/useDictation'
import { useKeepAboveKeyboard } from '@/composables/useKeepAboveKeyboard'
import { keyboardLikelyUp, useKeyboardInset } from '@/composables/useKeyboardInset'
import { voiceSupported } from '@/composables/useDictationVoice'
import { showNotice } from '@/composables/useNotices'
import type { DictationSection } from '@/lib/dictation-drafts'
import { QUEUED_SAVED_LINE, queuedStatusText } from '@/lib/dictation-queue'
import {
  ariaShortcut as ariaShortcutOf,
  DEVICE_PLATFORM,
  dictationHintFor,
  shortcutLabel,
  submitKeyModeOf,
} from '@/lib/dictation-platform'
import { errorAction, showUsage } from '@/lib/dictation-review'
import {
  INSECURE_CONTEXT_MESSAGE,
  liveSegments,
  VOICE_BUSY_MESSAGE,
  VOICE_OFFLINE_MESSAGE,
  VOICE_SPLIT_LOCKED_MESSAGE,
  remainingVoiceSeconds,
  showVoiceUsage,
  voiceButtonState,
  voiceExhaustedMessage,
  voiceUsageLine,
  type InsertPoint,
} from '@/lib/dictation-voice'
import { isSubmitKey } from '@/lib/quick-capture'
import { useMediaQuery } from '@/composables/useMediaQuery'
import DictationVoiceButton from './DictationVoiceButton.vue'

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
 * («+ Noch etwas erfassen») oder ein Diktat, das neu aufgeteilt wird.
 * Ohne `section` entsteht der Abschnitt mit dem ersten Zeichen. `layout`
 * `dialog` (Fenster «Neu erfassen», ab `md`) macht das grosse Feld höher; es
 * füllt das Fenster fester Höhe, ohne automatisches Wachsen, ein langer Text
 * scrollt im Feld. `page` (Seite `/erfassen`) hat die Grösse des früheren
 * Blatts. Nach erfolgreichem «Aufteilen» meldet der Baustein `split`.
 *
 * Seit Stufe 2 zeigt derselbe Baustein auch einen wartenden Text (`QUEUED`:
 * nur Lesen, mit «Jetzt versuchen», «Bearbeiten», «Entfernen») und einen,
 * der gerade oder im Hintergrund aufgeteilt wird (`PARSING`).
 *
 * Mit eingerichtetem Mikrofon (Deepgram, `docs/spec-diktat-stimme.md`, 2)
 * steht links vor «Aufteilen» der Mikrofon-Knopf. Während der Aufnahme ist
 * das Textfeld ausgeblendet; an seiner Stelle zeigt ein nicht fokussierbares
 * Feld den Text live (endgültige Teile normal, Zwischentext grau). So geht
 * die Bildschirmtastatur während der Aufnahme nicht auf. Danach ist der Text
 * normal bearbeitbar; aufgeteilt wird nie von selbst.
 */
const props = defineProps<{
  section: DictationSection | null
  compact?: boolean
  /** Ein noch nicht aufgeteilter Text lässt sich entfernen. */
  removable?: boolean
  /** Fenster (ab `md`) oder Seite `/erfassen` (Handy); Vorgabe `page`. */
  layout?: 'dialog' | 'page'
}>()
const emit = defineEmits<{ cancel: []; split: [] }>()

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

// ── Mikrofon ──────────────────────────────────────────────────────────────────
const voice = dictation.voice
const voiceStatus = computed(() => voice.status.data.value)
/** Die laufende Aufnahme schreibt in dieses Feld. */
const recordingHere = computed(() => voice.isRecordingFor(props.section))
const voiceState = computed(() =>
  voiceButtonState({
    enabled: voice.enabled.value,
    editable: props.section === null || props.section.state === 'DRAFT',
    secure: voiceSupported(),
    online: dictation.online.value,
    remainingSeconds: voiceStatus.value ? remainingVoiceSeconds(voiceStatus.value) : undefined,
    phase: voice.phase.value,
    recordingHere: recordingHere.value,
  }),
)
const showVoice = computed(() => voiceState.value !== 'HIDDEN')
/** Gesperrt mit Hinweis unter dem Feld. */
const voiceBlockedHint = computed(() => {
  switch (voiceState.value) {
    case 'OFFLINE':
      return VOICE_OFFLINE_MESSAGE
    case 'INSECURE':
      return INSECURE_CONTEXT_MESSAGE
    case 'EXHAUSTED':
      return voiceExhaustedMessage(voiceStatus.value?.dailySeconds ?? 0)
    case 'BUSY':
      return VOICE_BUSY_MESSAGE
    default:
      return null
  }
})
const voiceNotice = computed(() => (voice.hasNoticeFor(props.section) ? voice.notice.value : null))
/** Live-Anzeige: Text bis zur Einfügestelle, Zwischentext, Rest. */
const liveParts = computed(() => {
  const live = voice.live.value
  return recordingHere.value && live ? liveSegments(live, voice.interim.value) : null
})
const liveBox = ref<HTMLElement | null>(null)
/** Statustext für Bildschirmleser, nur bei Zustandswechsel. */
const voiceAnnouncement = ref('')

const canSplit = computed(
  () =>
    props.section !== null &&
    props.section.state === 'DRAFT' &&
    length.value > 0 &&
    !tooLong.value &&
    !disabledService.value &&
    !recordingHere.value,
)
const usage = computed(() => {
  const status = dictation.status.data.value
  const lines: string[] = []
  if (status && status.enabled && showUsage(status)) {
    lines.push(`Heute ${status.usedToday} von ${status.dailyLimit} Texten aufgeteilt`)
  }
  if (voiceStatus.value && showVoiceUsage(voiceStatus.value)) {
    lines.push(voiceUsageLine(voiceStatus.value))
  }
  return lines.length > 0 ? lines.join(' · ') : null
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
    ? '+ Noch etwas erfassen'
    : 'Einfach alles sagen oder schreiben: Termine, Aufgaben, Einkäufe, Pakete …',
)
const inDialog = computed(() => props.layout === 'dialog')

/*
 * Über der Bildschirmtastatur bleiben (24.12.2026, `docs/spec-erfassen.md`,
 * 21): Auf der Seite `/erfassen` klebt die Knopfzeile mit offener Tastatur
 * unten über ihr, und das grosse Feld schrumpft auf den sichtbaren Rest. In
 * der Prüfliste («+ Noch etwas erfassen») und im Fenster rollt
 * `useKeepAboveKeyboard` die Knöpfe beim Fokussieren über die Tastatur.
 */
const actions = ref<HTMLElement | null>(null)
const { inset, viewportHeight } = useKeyboardInset()
const pageKeyboard = computed(
  () => props.layout === 'page' && !props.compact && keyboardLikelyUp(inset.value),
)
useKeepAboveKeyboard(field, actions, { skip: () => pageKeyboard.value })
/** Platz über dem Feld (Kopf mit Reitern) und darunter (Hinweise, Knöpfe). */
const PAGE_CHROME_PX = 240
const pageFieldStyle = computed(() =>
  pageKeyboard.value && viewportHeight.value
    ? { flex: 'none', height: `${Math.max(96, viewportHeight.value - PAGE_CHROME_PX)}px` }
    : undefined,
)
const actionsStyle = computed(() =>
  pageKeyboard.value ? { bottom: `${inset.value}px` } : undefined,
)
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
  !props.compact && text.value.length === 0 && !recordingHere.value
    ? dictationHintFor(DEVICE_PLATFORM, voiceState.value === 'IDLE')
    : null,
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
  voice.clearNotice()
  dictation.setText(props.section?.sectionId ?? null, (event.target as HTMLTextAreaElement).value)
}

/**
 * Wohin der neue Text kommt (2.5): an den Cursor, wenn das Feld beim Tipp
 * auf das Mikrofon den Fokus hatte, sonst ans Ende. Gefragt wird im
 * `pointerdown`, bevor der Tipp den Fokus wegnimmt; nie `preventDefault`
 * (iOS schickt sonst kein `click`).
 */
let pressedAt: { at: InsertPoint | null; time: number } | null = null
/** So kurz nach dem `pointerdown` muss das `click` kommen, sonst gilt die Stelle nicht. */
const PRESS_MAX_MS = 1_000
function onVoicePointerDown(): void {
  const el = field.value
  pressedAt = {
    at:
      el && document.activeElement === el
        ? { start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length }
        : null,
    time: performance.now(),
  }
}

/** Tippen startet bzw. stoppt; synchron im `click` (AudioContext auf iOS). */
function onVoicePress(): void {
  // Ein abgebrochener Tipp (Finger weggezogen) liesse sonst eine alte Stelle
  // stehen, die ein späterer Start per Tastatur übernähme.
  const at = pressedAt && performance.now() - pressedAt.time < PRESS_MAX_MS ? pressedAt.at : null
  pressedAt = null
  if (voiceState.value === 'IDLE') {
    // Tastatur zu, damit der Text Platz hat; der Fokus kommt nie ins Feld.
    if (field.value && document.activeElement === field.value) field.value.blur()
    takeFieldText()
    // Grundlage ist der Feldinhalt: `props.section` ist bis zum nächsten
    // Rendern noch der alte Stand, und `at` stammt aus dem Feld.
    voice.start(props.section, at, field.value?.value ?? text.value)
  } else if (voiceState.value === 'STARTING' || voiceState.value === 'LISTENING') {
    voice.stop()
  }
}

watch(
  () => [recordingHere.value, voice.phase.value] as const,
  ([here, phase], previous) => {
    const wasHere = previous?.[0] ?? false
    if (here && phase === 'listening') voiceAnnouncement.value = 'Aufnahme läuft'
    if (wasHere && !here) {
      // Der Grund (etwa «Nach 5 Minuten beendet») gleich mit; Fehler liest
      // `role="alert"` vor.
      const info = voiceNotice.value?.kind === 'info' ? ` ${voiceNotice.value.text}` : ''
      voiceAnnouncement.value = `Aufnahme beendet.${info}`
      void focusAfterRecording()
    }
  },
  { flush: 'post' },
)

// Hinweise während der Aufnahme («Noch 30 Sekunden.») über die immer
// vorhandene Live-Region: eine, die erst mit ihrem Text entsteht, lesen
// Bildschirmleser oft nicht vor.
watch(
  () => voiceNotice.value,
  (notice) => {
    if (notice?.kind === 'info' && recordingHere.value) voiceAnnouncement.value = notice.text
  },
)

// Wächst der Text, ans Ende der eingefügten Stelle scrollen.
watch(liveParts, () => {
  void nextTick(() => {
    const box = liveBox.value
    const mark = box?.querySelector<HTMLElement>('[data-live-end]')
    if (box && mark) box.scrollTop = Math.max(0, mark.offsetTop - box.clientHeight + 32)
  })
})

/**
 * Nach dem Stopp (2.4): mit Maus oder Trackpad der Fokus ins Feld, Cursor
 * hinter den eingefügten Text. Nur Touch: kein Fokus, damit nicht die
 * Tastatur «Aufteilen» verdeckt.
 */
async function focusAfterRecording(): Promise<void> {
  if (submitMode.value !== 'MOD_ENTER') return
  const caret = voice.lastCaret.value
  await nextTick()
  const el = field.value
  if (!el || !caret || caret.sectionId !== props.section?.sectionId) return
  el.focus({ preventScroll: true })
  el.setSelectionRange(caret.caret, caret.caret)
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
    if (canSplit.value && props.section?.sectionId === sectionId) void splitNow(sectionId)
  })
}

/**
 * Aufteilen und melden (zählt als «zuletzt genutzt»). Gemeldet wird vorher,
 * synchron: Während `split` auf den Gerätespeicher wartet, kann dieses Feld
 * schon ausgehängt sein (in der Prüfliste verschwindet «+ Noch etwas
 * diktieren», solange der Text wartet), und Vue verwirft danach jedes `emit`.
 * Gemeldet wird nur, was `split` auch annimmt (Entwurf, Text, nicht zu lang).
 */
async function splitNow(sectionId: string): Promise<void> {
  const section = props.section
  const text = section?.sectionId === sectionId ? section.text.trim() : ''
  if (section?.state === 'DRAFT' && text && text.length <= DICTATION_MAX_TEXT_CHARS) {
    emit('split')
  }
  await dictation.split(sectionId)
}

/**
 * «Nochmals versuchen» bzw. «Nochmals aufteilen» nach einem Fehler im Feld:
 * neu aufteilen (über die Warteschlange). «Jetzt versuchen» an einem
 * wartenden Text: die Warteschlange sofort anstossen.
 */
function retry(): void {
  if (!props.section) return
  if (props.section.state === 'QUEUED') dictation.tryNow(props.section.sectionId)
  else void splitNow(props.section.sectionId)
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
  if (recordingHere.value) return
  event.preventDefault()
  submit()
}

function cancel(): void {
  if (props.section) dictation.stopWaiting(props.section.sectionId)
  emit('cancel')
}

function remove(): void {
  if (!props.section || recordingHere.value) return
  if (text.value.trim() && !window.confirm('Diesen Text verwerfen?')) return
  dictation.removeSection(props.section.sectionId)
}
</script>

<template>
  <!--
    Als Spalte: Das Textfeld schrumpft, Meldungen und Knöpfe bleiben darunter
    sichtbar, auch wenn die Tastatur das Fenster klein macht (iPad quer).
  -->
  <!--
    Auf der Seite ein Mindestmass, damit wartende Texte darüber (Stufe 2)
    Feld und «Aufteilen» nicht auf null drücken; das Fenster hat eine feste
    Höhe, dort begrenzt sich die Liste selbst.
  -->
  <div
    :class="
      compact
        ? 'space-y-2'
        : ['flex flex-auto flex-col gap-2', inDialog ? 'min-h-0 overflow-y-auto' : 'min-h-36']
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
      <label :for="id" class="sr-only">{{
        compact ? 'Noch etwas erfassen' : 'Sprechen oder schreiben'
      }}</label>
      <textarea
        v-show="!liveParts"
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
        :style="pageFieldStyle"
        @input="onInput"
        @keydown="onKeydown"
      />
      <!--
        Während der Aufnahme: dieselbe Form wie das Feld, aber nicht
        fokussierbar, damit die Bildschirmtastatur zu bleibt. Endgültiges
        normal, der Zwischentext grau.
      -->
      <div
        v-if="liveParts"
        ref="liveBox"
        class="block w-full overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-input bg-background px-3 py-2 text-base"
        :class="[fieldSize, compact && 'min-h-24']"
        aria-live="off"
        :aria-label="compact ? 'Noch etwas erfassen, Aufnahme läuft' : 'Aufnahme läuft'"
        role="textbox"
        aria-readonly="true"
        aria-multiline="true"
      >
        <span>{{ liveParts.head }}</span
        ><span v-if="liveParts.interim" class="text-muted-foreground">{{ liveParts.interim }}</span
        ><span data-live-end /><span>{{ liveParts.tail }}</span>
        <span
          v-if="!liveParts.head && !liveParts.interim && !liveParts.tail"
          class="text-muted-foreground"
          >{{
            voice.phase.value === 'listening' ? 'Sprich jetzt …' : 'Mikrofon wird geöffnet …'
          }}</span
        >
      </div>
      <span class="sr-only" role="status">{{ voiceAnnouncement }}</span>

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
        Bitte in zwei Texte aufteilen
      </p>
      <p v-else-if="disabledService && section" class="shrink-0 text-sm text-muted-foreground">
        Das Aufteilen ist nicht eingerichtet. Dein Text bleibt gespeichert.
      </p>

      <!-- Hinweise des Mikrofons: gesperrt, Meldung der letzten Aufnahme, Sperre von «Aufteilen». -->
      <p
        v-if="showVoice && voiceBlockedHint"
        :id="`${id}-voice`"
        class="shrink-0 text-xs text-muted-foreground"
      >
        {{ voiceBlockedHint }}
      </p>
      <p
        v-if="voiceNotice"
        class="shrink-0"
        :class="
          voiceNotice.kind === 'error'
            ? 'text-sm text-destructive'
            : 'text-xs text-muted-foreground'
        "
        :role="voiceNotice.kind === 'error' ? 'alert' : undefined"
      >
        {{ voiceNotice.text }}
      </p>
      <p v-if="recordingHere" class="shrink-0 text-xs text-muted-foreground">
        {{ VOICE_SPLIT_LOCKED_MESSAGE }}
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

      <!-- Auf der Seite mit offener Tastatur klebt die Zeile unten über ihr. -->
      <div
        v-if="!compact || section || showVoice"
        ref="actions"
        class="flex shrink-0 items-center gap-2"
        :class="pageKeyboard && 'sticky z-10 -mx-4 border-t bg-background px-4 py-2'"
        :style="actionsStyle"
        data-testid="dictation-actions"
      >
        <Button
          v-if="removable && section"
          variant="ghost"
          :disabled="recordingHere"
          @click="remove"
        >
          Entfernen
        </Button>
        <DictationVoiceButton
          v-if="showVoice"
          :state="voiceState"
          :seconds="voice.capturedSeconds.value"
          :described-by="`${id}-voice`"
          @pointerdown="onVoicePointerDown"
          @press="onVoicePress"
        />
        <Button
          v-if="!compact || section"
          class="flex-1"
          :disabled="!canSplit"
          :aria-keyshortcuts="submitMode === 'MOD_ENTER' ? ariaShortcut : undefined"
          @click="submit"
        >
          Aufteilen
        </Button>
        <!-- Mit Hardware-Tastatur macht Eingabe eine Zeile; das Kürzel steht daneben. -->
        <kbd
          v-if="submitMode === 'MOD_ENTER' && (!compact || section)"
          class="shrink-0 whitespace-nowrap rounded border bg-muted px-1.5 py-0.5 font-sans text-xs text-muted-foreground"
          aria-hidden="true"
        >
          {{ shortcut }}
        </kbd>
      </div>
    </template>
  </div>
</template>
