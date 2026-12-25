<script setup lang="ts">
import {
  DICTATION_FLAG_TEXTS,
  DICTATION_HINT_TEXTS,
  DICTATION_MAX_TEXT_CHARS,
  applyChange,
  changeSummary,
  isRedChange,
  selectedCandidate,
  type CompletenessEntryDto,
  type CompletenessField,
  type DictationChangeDraft,
  type DictationParsedCard,
  type DictationParseResponse,
} from '@planner/shared'
import { Mic } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { ApiError } from '@/api/client'
import {
  fetchDictationVoiceToken,
  reportDictationVoiceUsage,
  useCommitDictation,
  useDictationStatus,
  useDictationVoiceStatus,
  useParseDictation,
  useShops,
} from '@/api/queries'
import { qk } from '@/api/queryKeys'
import DictationVoiceButton from '@/components/dictation/DictationVoiceButton.vue'
import Button from '@/components/ui/Button.vue'
import { useDictationSamples } from '@/composables/useDictationSamples'
import { useDictationVoice, voiceSupported } from '@/composables/useDictationVoice'
import { useKeepAboveKeyboard } from '@/composables/useKeepAboveKeyboard'
import {
  answeredFields,
  dictationKindOf,
  keepsParseId,
  voiceAnswerError,
  voiceAnswerOffered,
  voiceAnswerPlaceholder,
} from '@/lib/completeness'
import { newUuid } from '@/lib/dictation-drafts'
import { answerSample } from '@/lib/dictation-samples'
import { remainingVoiceSeconds, voiceButtonState, voiceMaxSecondsOf } from '@/lib/dictation-voice'

/**
 * «Antwort sagen» im Durchgang Vervollständigen (Paket V2,
 * `docs/entwurf-orte-reihenfolge-nachfragen.md`, 10.3): gesprochen (Mikrofon
 * des Diktats oder die Diktierfunktion der Tastatur) oder getippt. Der Text
 * geht mit dem festen Eintrag an «Aufteilen» (zählt zum Tageslimit); zurück
 * kommt höchstens eine Änderung genau dieses Eintrags mit «vorher → nachher»
 * und «Übernehmen». Übernommen wird wie jede Änderung per Diktat (Verlauf,
 * Regeln, Rückgängig). Gesagtes zu anderen Einträgen fällt weg: «Der Rest
 * bitte über ‹Erfassen›».
 *
 * Ohne Empfang bleibt der Text stehen; nachgeschickt wird nichts.
 */
const props = defineProps<{
  entry: CompletenessEntryDto
  field: CompletenessField
  /** Der Durchgang schickt gerade eine Antwort. */
  busy: boolean
}>()
const emit = defineEmits<{
  /** Übernommen: diese Angaben sind erledigt; `entryId` für «Rückgängig». */
  answered: [fields: CompletenessField[], entryId: string]
  /** Rechnet oder übernimmt gerade: der Durchgang sperrt seine Knöpfe mit. */
  busy: [busy: boolean]
}>()

const id = useId()
const status = useDictationStatus()
const shops = useShops()
const parse = useParseDictation()
const commit = useCommitDictation()
const samples = useDictationSamples()
/** Ohne Netz gar nicht erst senden (wie beim Diktat). */
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false

const offered = computed(
  () => status.data.value?.enabled === true && voiceAnswerOffered(props.entry, props.field),
)

const open = ref(false)
const text = ref('')
const sending = ref(false)
const error = ref('')
const notice = ref('')
const result = shallowRef<DictationParseResponse | null>(null)
/** Der Text, zu dem `result` gehört. */
let answered = ''
/** Dieselbe `parseId` für denselben Text holt ein schon gerechnetes Ergebnis ab (Netzfehler). */
let pending: { parseId: string; text: string } | null = null
const textEl = ref<HTMLTextAreaElement | null>(null)
const openEl = ref<HTMLButtonElement | null>(null)
/** «Senden» und «Abbrechen»: beim Tippen über der Bildschirmtastatur halten. */
const actionsEl = ref<HTMLElement | null>(null)
useKeepAboveKeyboard(textEl, actionsEl)
const cardEl = ref<HTMLElement | null>(null)
const placeholder = computed(() => voiceAnswerPlaceholder(props.entry.entityType, props.field))

/*
 * Solange gerechnet oder übernommen wird, wartet der Durchgang: sonst hängte
 * «Überspringen» oder «30 Min» diese Karte aus, die Änderung käme trotzdem an,
 * aber ohne «Rückgängig» (Vue verwirft ein emit nach dem Aushängen).
 */
watch(sending, (now) => emit('busy', now))
onBeforeUnmount(() => {
  if (sending.value) emit('busy', false)
})

const card = computed<(DictationParsedCard & { draft: DictationChangeDraft }) | null>(() => {
  const first = result.value?.cards[0]
  return first && first.draft.kind === 'CHANGE'
    ? (first as DictationParsedCard & { draft: DictationChangeDraft })
    : null
})
const applied = computed(() => {
  const current = card.value
  const chosen = current ? selectedCandidate(current.draft) : null
  if (!current || !chosen) return null
  return applyChange(chosen.before, 'UPDATE', current.draft.changes, {
    shops: shops.data.value ?? [],
  })
})
const lines = computed(() => {
  const current = card.value
  const chosen = current ? selectedCandidate(current.draft) : null
  if (!current || !chosen || !applied.value || !result.value) return []
  return changeSummary(chosen.before, 'UPDATE', applied.value, result.value.today)
})
const red = computed(() => (card.value ? isRedChange(card.value.draft) : false))
const problems = computed(() =>
  (card.value?.draft.flags ?? [])
    .filter((flag) => flag.level !== 'UNSURE')
    .map((flag) => DICTATION_FLAG_TEXTS[flag.code]),
)
const unsure = computed(() =>
  (card.value?.draft.flags ?? [])
    .filter((flag) => flag.level === 'UNSURE')
    .map((flag) => DICTATION_FLAG_TEXTS[flag.code]),
)
const hints = computed(() =>
  (card.value?.draft.hints ?? []).map((hint) => DICTATION_HINT_TEXTS[hint.code]),
)
const rest = computed(() => (result.value?.discarded ?? 0) > 0)
/** Was die Live-Region ansagt: Vorschlag, «nichts dabei», Rest, «Übernommen.». */
const announcement = computed(() => {
  if (result.value) {
    const parts = card.value
      ? [
          ...lines.value.map((line) =>
            [line.label, `${line.from} → ${line.to}`].filter(Boolean).join(': '),
          ),
          ...problems.value,
          ...(red.value ? ['Bitte genauer sagen oder die Knöpfe nutzen.'] : []),
        ]
      : ['Dazu war nichts für diesen Eintrag dabei.']
    if (rest.value) parts.push('Der Rest bitte über «Erfassen».')
    return parts.join(' ')
  }
  return error.value ? '' : notice.value
})

function openField(): void {
  open.value = true
  void nextTick(() => textEl.value?.focus())
}

function reset(): void {
  result.value = null
  error.value = ''
}

/**
 * Das Diktat zum Verbessern aufbewahren, wie in der Prüfliste: bei «Übernehmen»
 * und bei «Verwerfen», im Hintergrund.
 */
function keepAnswer(adopted: boolean, dictationId = newUuid()): void {
  if (!result.value) return
  const sample = answerSample({ dictationId, text: answered, response: result.value, adopted })
  if (sample) samples.keep([sample])
}

/** Verwerfen: der Vorschlag fällt weg, der Text bleibt zum Nachbessern. */
function discard(): void {
  keepAnswer(false)
  reset()
  void nextTick(() => textEl.value?.focus())
}

/** Abbrechen: Aufnahme beenden, Vorschlag und Meldung weg, Fokus zurück auf «Antwort sagen». */
function cancel(): void {
  if (recording.value) voice.stop()
  reset()
  notice.value = ''
  open.value = false
  void nextTick(() => openEl.value?.focus())
}

async function send(): Promise<void> {
  const said = text.value.trim()
  if (!said || sending.value || recording.value) return
  error.value = ''
  notice.value = ''
  result.value = null
  if (!isOnline()) {
    error.value = voiceAnswerError(null)
    return
  }
  const parseId = pending && pending.text === said ? pending.parseId : newUuid()
  pending = { parseId, text: said }
  sending.value = true
  try {
    const response = await parse.mutateAsync({
      body: {
        parseId,
        text: said,
        dictatedAt: new Date().toISOString(),
        target: { entityType: dictationKindOf(props.entry.entityType), id: props.entry.id },
      },
    })
    pending = null
    answered = said
    result.value = response
    // Der Vorschlag (oder «nichts dabei») bekommt den Fokus; «Senden» ist gesperrt.
    void nextTick(() => cardEl.value?.focus())
  } catch (cause) {
    const status = cause instanceof ApiError ? cause.status : null
    const code = cause instanceof ApiError ? (cause.code ?? null) : null
    if (!keepsParseId(status, code)) pending = null
    error.value = voiceAnswerError(status === null ? null : (code ?? `HTTP_${status}`))
    // «Senden» war gesperrt und hat den Fokus verloren: zurück in den Text.
    void nextTick(() => textEl.value?.focus())
  } finally {
    sending.value = false
  }
}

async function adopt(): Promise<void> {
  const current = card.value
  const done = applied.value
  if (!current || !done || red.value || sending.value || !result.value) return
  sending.value = true
  error.value = ''
  const dictationId = newUuid()
  try {
    const response = await commit.mutateAsync({
      dictationId,
      entries: [
        { entryId: current.entryId, dictatedAt: result.value.dictatedAt, draft: current.draft },
      ],
    })
    const outcome = response.results[0]
    if (!outcome || outcome.status === 'FAILED') {
      error.value = outcome?.error?.message ?? 'Das hat nicht geklappt.'
      return
    }
    keepAnswer(true, dictationId)
    const fields = answeredFields(props.entry, done)
    text.value = ''
    result.value = null
    open.value = false
    notice.value = 'Übernommen.'
    emit('answered', fields, current.entryId)
  } catch (cause) {
    error.value =
      cause instanceof ApiError
        ? cause.message || 'Das hat nicht geklappt.'
        : voiceAnswerError(null)
  } finally {
    sending.value = false
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    void send()
  }
}

// ── Mikrofon (Deepgram, wie beim Diktat) ────────────────────────────────────

const queryClient = useQueryClient()
const voiceStatus = useDictationVoiceStatus()
const invalidateVoice = () =>
  void queryClient.invalidateQueries({ queryKey: qk.dictation.voiceStatus() })
const voice = useDictationVoice({
  fetchToken: fetchDictationVoiceToken,
  reportUsage: (sessionId, seconds, init) =>
    reportDictationVoiceUsage({ sessionId, seconds }, init).finally(invalidateVoice),
  onFinal: (piece) => {
    const clean = piece.trim()
    if (!clean) return
    const base = text.value.replace(/\s+$/, '')
    text.value = Array.from(base ? `${base} ${clean}` : clean)
      .slice(0, DICTATION_MAX_TEXT_CHARS)
      .join('')
  },
  onFinished: () => undefined,
})
const recording = computed(() => voice.phase.value !== 'idle')
const voiceState = computed(() => {
  const current = voiceStatus.data.value
  return voiceButtonState({
    enabled: current?.enabled,
    editable: !sending.value,
    secure: voiceSupported(),
    online: isOnline(),
    remainingSeconds: current ? remainingVoiceSeconds(current) : undefined,
    phase: voice.phase.value,
    recordingHere: true,
  })
})
function onVoicePress(): void {
  if (recording.value) {
    voice.stop()
    return
  }
  const current = voiceStatus.data.value
  if (!current?.enabled) return
  reset()
  voice.start({ maxSeconds: voiceMaxSecondsOf(current), configMaxSeconds: current.maxSeconds })
}
const liveText = computed(() =>
  recording.value && voice.interim.value ? `${text.value} ${voice.interim.value}`.trim() : null,
)
</script>

<template>
  <div v-if="offered" class="space-y-2" data-testid="completeness-voice">
    <button
      v-if="!open"
      ref="openEl"
      type="button"
      class="flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      :disabled="busy"
      data-testid="completeness-voice-open"
      @click="openField"
    >
      <Mic class="size-4" aria-hidden="true" />
      Antwort sagen
    </button>

    <form v-else class="space-y-2" @submit.prevent="send">
      <label :for="`${id}-text`" class="text-sm font-medium">Antwort sagen</label>
      <div class="flex items-start gap-2">
        <textarea
          :id="`${id}-text`"
          ref="textEl"
          v-model="text"
          rows="2"
          :maxlength="DICTATION_MAX_TEXT_CHARS"
          :readonly="recording"
          class="min-h-11 w-full flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
          :placeholder="placeholder"
          :aria-describedby="`${id}-help`"
          @input="reset"
          @keydown="onKeydown"
        />
        <DictationVoiceButton
          v-if="voiceState !== 'HIDDEN'"
          :state="voiceState"
          :seconds="voice.capturedSeconds.value"
          @press="onVoicePress"
        />
      </div>
      <p v-if="liveText" class="text-sm text-muted-foreground" aria-hidden="true">
        {{ liveText }}
      </p>
      <p :id="`${id}-help`" class="text-xs text-muted-foreground">
        Gilt nur für diesen Eintrag; zählt zum Tageslimit.
      </p>
      <p v-if="voice.notice.value" class="text-sm text-muted-foreground" role="status">
        {{ voice.notice.value.text }}
      </p>
      <div ref="actionsEl" class="flex gap-2">
        <Button
          type="submit"
          variant="outline"
          :disabled="busy || sending || recording || !text.trim()"
          data-testid="completeness-voice-send"
        >
          {{ sending && !card ? 'Wird verstanden …' : 'Senden' }}
        </Button>
        <Button type="button" variant="ghost" :disabled="sending" @click="cancel">
          Abbrechen
        </Button>
      </div>
    </form>

    <!-- Immer im DOM: Vorleser sagen eine Live-Region nur an, wenn sie schon da war. -->
    <div class="sr-only" role="status" aria-live="polite">{{ announcement }}</div>

    <div
      v-if="result"
      ref="cardEl"
      tabindex="-1"
      class="space-y-2 rounded-md border p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label="Vorschlag zu dieser Antwort"
      data-testid="completeness-voice-card"
    >
      <template v-if="card">
        <ul class="space-y-0.5">
          <li v-for="(line, index) in lines" :key="index">
            <span v-if="line.label" class="text-muted-foreground">{{ line.label }}: </span>
            <span class="text-muted-foreground">{{ line.from }}</span>
            →
            <span class="font-medium">{{ line.to }}</span>
          </li>
        </ul>
        <p v-for="problem in problems" :key="problem" class="text-destructive">{{ problem }}</p>
        <p v-for="mark in unsure" :key="mark" class="text-amber-700 dark:text-amber-400">
          {{ mark }}
        </p>
        <p v-for="hint in hints" :key="hint" class="text-muted-foreground">{{ hint }}</p>
        <p v-if="red" class="text-muted-foreground">Bitte genauer sagen oder die Knöpfe nutzen.</p>
      </template>
      <p v-else>Dazu war nichts für diesen Eintrag dabei.</p>
      <p v-if="rest" class="text-muted-foreground" data-testid="completeness-voice-rest">
        Der Rest bitte über «Erfassen».
      </p>
      <div v-if="card" class="flex gap-2">
        <Button
          :disabled="busy || sending || red"
          data-testid="completeness-voice-adopt"
          @click="adopt"
        >
          Übernehmen
        </Button>
        <Button variant="ghost" :disabled="sending" @click="discard">Verwerfen</Button>
      </div>
    </div>

    <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="text-sm text-muted-foreground">{{ notice }}</p>
  </div>
</template>
