<script setup lang="ts">
import {
  DICTATION_FLAG_TEXTS,
  ENTITY_KIND_LABELS,
  applyChange,
  changeOpLabel,
  changeSummary,
  selectedCandidate,
  stepLinesOf,
  type DictationChangeDraft,
  type DictationChangeOp,
  type DictationChangeValues,
  type DictationEntityKind,
  type DictationExistingDuplicate,
  type DictationFlag,
  type DictationShopRef,
  type PlainDate,
  type ShopDto,
  type StepLine,
} from '@planner/shared'
import {
  CalendarClock,
  Check,
  CircleCheck,
  Info,
  ListPlus,
  PencilLine,
  Trash2,
  X,
} from 'lucide-vue-next'
import { computed, ref, useId, watch } from 'vue'
import PlaceCombo from '@/components/place/PlaceCombo.vue'
import Button from '@/components/ui/Button.vue'
import { useCardAsks } from '@/composables/useCardAsks'
import { injectDictation } from '@/composables/useDictation'
import type { DictationCard } from '@/lib/dictation-drafts'
import { changeHintTexts, isRed } from '@/lib/dictation-review'
import { stepsOf } from '@/lib/dictation-steps'
import DictationKindPicker from './DictationKindPicker.vue'
import DictationPlacesField from './DictationPlacesField.vue'
import DictationQuestionRow from './DictationQuestionRow.vue'
import DictationStepsField from './DictationStepsField.vue'
import DictationTargetPicker from './DictationTargetPicker.vue'

/**
 * Eine Änderungskarte der Prüfliste (`docs/spec-diktat-aendern.md`, 10).
 *
 * Zeile 1: Symbol und Wort der Operation · Art, rechts der Haken. Zeile 2:
 * der gewählte Eintrag bzw. die Stichworte. Zeile 3: «vorher → nachher»
 * (vorher grau, nachher fett). Mehrere Kandidaten: rot «Eintrag wählen» und
 * eine Liste zur Wahl; keiner: grau «Kein passender Eintrag gefunden», nicht
 * anhakbar. Löschkarten haben eine rote linke Kante. Bearbeiten in der Karte:
 * Operation, Eintrag, neue Werte; «Stattdessen neu anlegen» macht daraus eine
 * neue Karte.
 */
const props = defineProps<{
  card: DictationCard & { draft: DictationChangeDraft }
  shops: ShopDto[]
  today: PlainDate
  open: boolean
}>()
const emit = defineEmits<{
  toggleOpen: []
  /** Zweites Argument: die Überschrift der Vorschau («Gewählter Eintrag»). */
  showDuplicate: [DictationExistingDuplicate, string]
  /** Eine Rückfrage wurde beantwortet: der Satz für Vorleser. */
  answered: [string]
}>()

const dictation = injectDictation()
const uid = useId()
const fieldId = (name: string) => `${uid}-${name}`
const othersOpen = ref(false)
const newKindOpen = ref(false)

const draft = computed(() => props.card.draft)
const entryId = computed(() => props.card.entryId)
const selected = computed(() => selectedCandidate(draft.value))
const applied = computed(() =>
  selected.value && draft.value.op
    ? applyChange(selected.value.before, draft.value.op, draft.value.changes, {
        shops: props.shops,
      })
    : null,
)
const kind = computed<DictationEntityKind | null>(
  () => selected.value?.entityKind ?? draft.value.targetKind,
)
const opWord = computed(() =>
  changeOpLabel(draft.value.op, selected.value?.before ?? null, applied.value?.touched ?? []),
)
const summary = computed(() =>
  selected.value && draft.value.op && applied.value
    ? changeSummary(selected.value.before, draft.value.op, applied.value, props.today)
    : [],
)
const isDelete = computed(() => draft.value.op === 'DELETE')

const root = ref<HTMLElement | null>(null)
const cardTitle = computed(() => selected.value?.before.title || draft.value.query.title || '')
const asks = useCardAsks({
  card: () => props.card,
  title: () => cardTitle.value,
  shops: () => props.shops,
  open: () => props.open,
  root,
  toggleOpen: () => emit('toggleOpen'),
  answered: (text) => emit('answered', text),
})
const rows = asks.rows

const noTarget = computed(() => draft.value.candidates.length === 0)
const red = computed(() => isRed(draft.value))
/** Schritte, die dazukommen sollen (ohne gewählte Aufgabe steht kein «nachher» da). */
const steps = computed(() => stepsOf(draft.value))
/** Angehängt wird immer lose, darum nur Titel. */
const stepRows = computed(() => stepLinesOf({ steps: steps.value }))
/** «Neue Aufgabe ‹…› mit diesen Schritten» steht da und ersetzt «Stattdessen neu anlegen». */
const offersNewTask = computed(() => !selected.value && steps.value.length > 0)

const OP_ICONS = {
  Verschieben: CalendarClock,
  Ändern: PencilLine,
  'Schritte ergänzen': ListPlus,
  Löschen: Trash2,
  Absagen: Trash2,
} as const
const icon = computed(
  () =>
    OP_ICONS[opWord.value as keyof typeof OP_ICONS] ?? (draft.value.op ? CircleCheck : PencilLine),
)

function reasonOf(flag: DictationFlag): string {
  return flag.detail
    ? `${DICTATION_FLAG_TEXTS[flag.code]} (${flag.detail})`
    : DICTATION_FLAG_TEXTS[flag.code]
}
const redFlags = computed(() => draft.value.flags.filter((f) => f.level !== 'UNSURE'))
/** Alles Rote steht schon als Rückfrage da: kein roter Rahmen, kein «Wird nicht übernommen». */
const onlyAsked = computed(() => redFlags.value.length > 0 && redFlags.value.every(asks.covered))
// Bei `lostCheck` sagt die Zeile «Haken entfernt …» dasselbe wie TARGET_CHANGED.
const yellowFlags = computed(() =>
  draft.value.flags.filter(
    (f) =>
      f.level === 'UNSURE' &&
      f.code !== 'TARGET_NOT_FOUND' &&
      !(props.card.lostCheck && f.code === 'TARGET_CHANGED'),
  ),
)
/** Ohne die Marken, die schon als Rückfrage dastehen. */
const shownYellow = computed(() => yellowFlags.value.filter((flag) => !asks.covered(flag)))
const hints = computed(() => changeHintTexts(draft.value, kind.value))
/** Die Auswahl ist offen sichtbar (rot «Eintrag wählen» steht schon darüber). */
const choosing = computed(() => !noTarget.value && draft.value.targetId === null)
/** Ohne Kandidat: «nicht mehr vorhanden» statt «nichts gefunden», wenn er verschwand. */
const noTargetText = computed(() =>
  draft.value.flags.some((f) => f.code === 'TARGET_GONE')
    ? DICTATION_FLAG_TEXTS.TARGET_GONE
    : DICTATION_FLAG_TEXTS.TARGET_NOT_FOUND,
)
const firstRedReason = computed(() => {
  const flag = redFlags.value.find(
    (f) =>
      !asks.covered(f) &&
      f.code !== 'TARGET_NOT_FOUND' &&
      !(noTarget.value && f.code === 'TARGET_GONE') &&
      !(choosing.value && f.code === 'TARGET_CHOOSE'),
  )
  if (flag) return reasonOf(flag)
  if (draft.value.op === null) return DICTATION_FLAG_TEXTS.OP_MISSING
  return null
})

// ── Bearbeiten ───────────────────────────────────────────────────────────────

const INPUT =
  'block h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function valueOf(event: Event): string {
  return (event.target as HTMLInputElement | HTMLSelectElement).value
}
/**
 * Leer heisst hier «nicht ändern» (`DictationChangeValues`: `null`). Wer
 * ein Feld leert, bekommt deshalb den bisherigen Wert zurück; die Felder
 * sind mit «leer = bleibt» beschriftet (Leeren geht im Planer selbst).
 */
const textOrNull = (event: Event): string | null => valueOf(event).trim() || null
const dateOrNull = (event: Event): string | null => valueOf(event) || null

function edit(patch: Partial<DictationChangeValues>): void {
  dictation.editChange(entryId.value, patch)
}

function editSteps(rows: readonly StepLine[]): void {
  edit({ steps: rows.length > 0 ? rows.map((row) => row.title) : null })
}

function setOp(op: DictationChangeOp): void {
  dictation.setChangeOp(entryId.value, op)
}

/** Die Werte «nachher» (vorbelegt in den Feldern). */
const after = computed(() => applied.value?.after ?? selected.value?.before ?? null)

const OPS: Array<{ op: DictationChangeOp; label: string }> = [
  { op: 'UPDATE', label: 'Ändern' },
  { op: 'DONE', label: 'Erledigt' },
  { op: 'DELETE', label: 'Löschen' },
]
function opLabel(op: DictationChangeOp): string {
  if (op === 'UPDATE') return 'Ändern'
  return changeOpLabel(op, selected.value?.before ?? null)
}

function shopSelectValue(): string {
  const shops = draft.value.changes.shops
  const first = shops?.[0]
  if (first?.kind === 'MATCH') return `id:${first.shopId}`
  if (first?.kind === 'NEW') return 'new'
  const before = after.value
  if (before?.kind === 'ITEM' && before.shops[0]) return `id:${before.shops[0].shopId}`
  return ''
}
function editShop(event: Event): void {
  const value = valueOf(event)
  if (value.startsWith('id:')) edit({ shops: [{ kind: 'MATCH', shopId: value.slice(3) }] })
}

/** Händler und Abhol- bzw. Abgabeort einer Sendung, soweit die Änderung sie nennt. */
const shipmentPlaces = computed(() => {
  const target = after.value
  if (target?.kind !== 'SHIPMENT') return []
  const { shipmentType } = target
  return (['merchant', 'pickupPlace'] as const).flatMap((field) => {
    const place = draft.value.changes[field]
    if (!place) return []
    const current = place.kind === 'MATCH' ? place.shopId : ''
    const name = place.kind === 'MATCH' ? 'Ort gelöscht' : null
    return {
      field,
      label: field === 'merchant' ? 'Händler' : shipmentType === 'READY' ? 'Abholort' : 'Abgabeort',
      value: props.shops.some((shop) => shop.id === current) ? current : '',
      /** Was gerade gilt, aber in der Liste fehlt. */
      unlisted: props.shops.some((shop) => shop.id === current)
        ? null
        : (name ??
          (place.kind === 'NEW'
            ? `${place.newShop} · ${place.online ? 'neuer Online-Ort' : 'neuer Ort'}`
            : place.kind === 'AMBIGUOUS'
              ? `«${place.query}»: Ort wählen`
              : '')),
      // Abgeholt und abgegeben wird nur vor Ort; ein schon gewählter Online-Ort bleibt sichtbar.
      shops: props.shops.filter(
        (shop) => field === 'merchant' || shop.kind !== 'ONLINE' || shop.id === current,
      ),
    }
  })
})

function editShipmentPlace(field: 'merchant' | 'pickupPlace', event: Event): void {
  const shopId = valueOf(event)
  if (shopId) edit({ [field]: { kind: 'MATCH', shopId } })
}

// ── Orte (Paket D1) ──────────────────────────────────────────────────────────

const beforePlaces = computed(() =>
  selected.value?.before.kind === 'TASK' ? (selected.value.before.places ?? []) : [],
)

/**
 * Mögliche Orte einer Aufgabe nachher, als Ortsbezüge für das Feld. Ein
 * mehrdeutiger genannter Ort lässt «nachher» auf dem Stand von vorher; dann
 * zeigt das Feld vorher ohne die wegfallenden plus die genannten Bezüge, damit
 * man unter den Kandidaten wählen kann.
 */
const taskPlaceRefs = computed<DictationShopRef[]>(() => {
  if (after.value?.kind !== 'TASK') return []
  const named = draft.value.changes.shops ?? []
  if (named.some((ref) => ref.kind === 'AMBIGUOUS')) {
    const removed = new Set(
      (draft.value.changes.removePlaces ?? []).flatMap((ref) =>
        ref.kind === 'MATCH' ? [ref.shopId] : [],
      ),
    )
    const kept = beforePlaces.value
      .filter((place) => !removed.has(place.shopId))
      .map((place): DictationShopRef => ({ kind: 'MATCH', shopId: place.shopId }))
    const keptIds = new Set(beforePlaces.value.map((place) => place.shopId))
    return [...kept, ...named.filter((ref) => ref.kind !== 'MATCH' || !keptIds.has(ref.shopId))]
  }
  return (after.value.places ?? []).map((place) =>
    place.shopId === ''
      ? ({
          kind: 'NEW',
          newShop: place.name,
          ...(place.online ? { online: true } : {}),
        } as const)
      : ({ kind: 'MATCH', shopId: place.shopId } as const),
  )
})
const beforePlaceNames = computed(() =>
  Object.fromEntries(beforePlaces.value.map((place) => [place.shopId, place.name])),
)

/** Gewählte Orte → «kommen dazu» und «fallen weg» gegenüber vorher. */
function editTaskPlaces(refs: DictationShopRef[]): void {
  const beforeIds = new Set(beforePlaces.value.map((place) => place.shopId))
  const keptIds = new Set(refs.flatMap((ref) => (ref.kind === 'MATCH' ? [ref.shopId] : [])))
  const added = refs.filter((ref) => ref.kind !== 'MATCH' || !beforeIds.has(ref.shopId))
  const removed = beforePlaces.value
    .filter((place) => !keptIds.has(place.shopId))
    .map((place): DictationShopRef => ({ kind: 'MATCH', shopId: place.shopId }))
  edit({
    shops: added.length > 0 ? added : null,
    removePlaces: removed.length > 0 ? removed : null,
    // Ein als Ort aus der Liste genannter Ort (`location` mit `placeId`) steckt
    // jetzt in den Bezügen oben; sonst käme er zurück bzw. würde zur Notiz.
    ...(draft.value.changes.placeId !== null ? { location: null, placeId: null } : {}),
  })
}

/* Ort eines Termins: lokal geführt, in die Karte beim Wählen bzw. Verlassen des Felds. */
const placeText = ref('')
const placeLink = ref<string | null>(null)
watch(
  () => (after.value?.kind === 'EVENT' ? [after.value.location, after.value.placeId] : null),
  (value) => {
    if (!value) return
    placeText.value = value[0] ?? ''
    placeLink.value = value[1] ?? null
  },
  { immediate: true },
)
watch(placeLink, (id, before) => {
  if (id !== null && id !== before) commitPlace()
})

function commitPlace(): void {
  const current = after.value
  if (current?.kind !== 'EVENT') return
  const location = placeText.value.trim() || null
  if (location === null) {
    // Leer heisst «bleibt»: die diktierte Ortsänderung verwerfen und wieder
    // den Ort zeigen, der dann gilt.
    const ch = draft.value.changes
    if (ch.location !== null || ch.placeId !== null || ch.shops !== null) {
      edit({ location: null, placeId: null, shops: null })
    }
    const next = after.value
    if (next?.kind === 'EVENT') {
      placeText.value = next.location ?? ''
      placeLink.value = next.placeId ?? null
    }
    return
  }
  const placeId = placeLink.value
  if (location === current.location && placeId === (current.placeId ?? null)) return
  edit({ location, placeId })
}

function openInPlanner(): void {
  const candidate = selected.value
  if (!candidate) return
  emit(
    'showDuplicate',
    {
      source: 'EXISTING',
      entityKind: candidate.entityKind,
      entityId: candidate.entityId,
      label: candidate.label,
      match: 'TITLE',
    },
    'Gewählter Eintrag',
  )
}

function openByList(): void {
  if (!props.open) emit('toggleOpen')
}

function createInstead(toKind: DictationEntityKind): void {
  newKindOpen.value = false
  dictation.switchKind(entryId.value, toKind)
  // Diese Karte verschwindet samt Artauswahl: der Fokus geht zur neuen.
  dictation.landingCardId.value = entryId.value
}
</script>

<template>
  <article
    :id="`dictation-card-${card.entryId}`"
    ref="root"
    class="scroll-mt-4 space-y-2 rounded-lg border bg-card p-3"
    :class="[
      isDelete ? 'border-l-4 border-l-destructive' : '',
      (card.checked && red && !noTarget && !onlyAsked) || card.lastError
        ? 'border-destructive/60'
        : '',
      card.lostCheck ? 'border-warning' : '',
      noTarget ? 'border-dashed bg-muted/40' : '',
    ]"
    data-testid="dictation-change-card"
  >
    <!-- Zeile 1: Operation · Art, Haken -->
    <div class="flex items-start gap-2">
      <span
        class="flex size-11 shrink-0 items-center justify-center rounded-md border"
        :class="isDelete ? 'text-destructive' : ''"
        aria-hidden="true"
      >
        <component :is="icon" class="size-5" />
      </span>
      <button
        type="button"
        class="min-h-11 min-w-0 flex-1 py-1 text-left"
        data-card-title
        :aria-expanded="open"
        @click="emit('toggleOpen')"
      >
        <span
          class="block text-sm"
          :class="isDelete ? 'text-destructive' : 'text-muted-foreground'"
        >
          <template v-if="draft.op === null">
            <span class="font-bold text-destructive" aria-hidden="true">!</span>
            {{ DICTATION_FLAG_TEXTS.OP_MISSING }}
          </template>
          <template v-else>{{ opWord }}</template>
          <template v-if="kind"> · {{ ENTITY_KIND_LABELS[kind] }}</template>
        </span>
        <span class="block font-medium break-words">
          {{ selected?.label ?? draft.query.title ?? 'ohne Titel' }}
        </span>
      </button>
      <button
        type="button"
        role="checkbox"
        :aria-checked="card.checked"
        :aria-disabled="noTarget"
        :disabled="noTarget"
        :aria-label="`${draft.query.title || 'Änderung'} übernehmen`"
        class="flex size-11 shrink-0 items-center justify-center disabled:opacity-40"
        @click="dictation.toggle(card.entryId)"
      >
        <span
          class="flex size-7 items-center justify-center rounded-md border-2"
          :class="
            card.checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
          "
        >
          <Check v-if="card.checked" class="size-5" aria-hidden="true" />
        </span>
      </button>
    </div>

    <!-- Kein Kandidat -->
    <p v-if="noTarget" class="flex items-center gap-1.5 text-sm text-muted-foreground">
      <Info class="size-4 shrink-0" aria-hidden="true" />
      {{ noTargetText }}
    </p>

    <!-- Zeile 3: vorher → nachher -->
    <!-- Ein Tipp auf die Liste öffnet die Karte wie der Titel (der Knopf für Tastatur und Vorlesen). -->
    <ul
      v-if="summary.length > 0"
      class="space-y-0.5 text-sm"
      :class="open ? '' : 'cursor-pointer'"
      aria-label="Änderung"
      @click="openByList"
    >
      <li v-for="(line, index) in summary" :key="index" class="break-words">
        <span v-if="line.label" class="text-muted-foreground">{{ line.label }}: </span>
        <!-- Dazugekommenes (Schritt, Notiz) hat kein «vorher». -->
        <template v-if="line.from">
          <span class="sr-only">von </span>
          <span class="text-muted-foreground">{{ line.from }}</span>
          <span aria-hidden="true"> → </span>
          <span class="sr-only"> zu </span>
        </template>
        <span class="font-medium" :class="isDelete ? 'text-destructive' : ''">{{ line.to }}</span>
      </li>
    </ul>

    <!-- Noch keine Aufgabe gewählt: was dazukommen soll; aufgeklappt steht unten das Feld. -->
    <ul
      v-if="offersNewTask && !open"
      class="cursor-pointer space-y-0.5 border-l-2 pl-3 text-sm"
      aria-label="Schritte"
      data-testid="dictation-card-steps"
      @click="openByList"
    >
      <li v-for="(step, index) in steps" :key="index" class="break-words">{{ step }}</li>
    </ul>

    <!-- Mehrere Kandidaten -->
    <template v-if="choosing">
      <p class="text-sm font-medium text-destructive">
        <span aria-hidden="true">!</span> {{ DICTATION_FLAG_TEXTS.TARGET_CHOOSE }}
      </p>
      <DictationTargetPicker
        :candidates="draft.candidates"
        :selected="draft.targetId"
        @choose="dictation.chooseTarget(card.entryId, $event)"
      />
    </template>
    <template v-else-if="draft.candidates.length > 1">
      <button
        type="button"
        class="min-h-11 text-xs text-muted-foreground underline-offset-2 hover:underline"
        :aria-expanded="othersOpen"
        @click="othersOpen = !othersOpen"
      >
        Anderer Eintrag?
      </button>
      <DictationTargetPicker
        v-if="othersOpen"
        :candidates="draft.candidates"
        :selected="draft.targetId"
        @choose="dictation.chooseTarget(card.entryId, $event)"
      />
    </template>

    <!-- Unter den Kandidaten, damit ein Fehltipp nicht an der Auswahl vorbeiführt. -->
    <Button
      v-if="offersNewTask"
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full min-w-0 py-2 text-left whitespace-normal max-md:h-auto"
      data-testid="dictation-steps-new-task"
      @click="dictation.stepsAsNewTask(card.entryId)"
    >
      <span class="min-w-0 break-words">
        Neue Aufgabe «{{ draft.query.title || 'ohne Titel' }}» mit
        {{ steps.length === 1 ? 'diesem Schritt' : `diesen ${steps.length} Schritten` }}
      </span>
    </Button>

    <DictationQuestionRow
      v-for="ask in rows"
      :key="ask.id"
      :ask="ask"
      :card-title="cardTitle"
      :disabled="asks.disabled.value"
      @answer="asks.answer(ask, $event)"
      @other="asks.other(ask)"
    />

    <!-- Marken und Hinweise -->
    <ul v-if="shownYellow.length > 0" class="space-y-0.5 text-xs">
      <li v-for="flag in shownYellow" :key="`${flag.field}-${flag.code}-${flag.detail}`">
        <span class="font-bold" aria-hidden="true">?</span>
        <span class="sr-only">unsicher:</span> {{ reasonOf(flag) }}
      </li>
    </ul>
    <div class="space-y-1 text-xs text-muted-foreground">
      <p v-for="line in hints" :key="line">{{ line }}</p>
      <p v-if="card.lostCheck" class="text-foreground">
        Haken entfernt: der Eintrag wurde inzwischen geändert.
      </p>
    </div>

    <p v-if="card.lastError" class="text-sm text-destructive" role="alert">
      Nicht gespeichert: {{ card.lastError.message }}
    </p>
    <p v-else-if="card.checked && red && firstRedReason" class="text-sm text-destructive">
      Wird nicht übernommen: {{ firstRedReason }}
    </p>

    <!-- Bearbeiten -->
    <div v-if="open" class="space-y-3 border-t pt-3">
      <p v-if="draft.fragment" class="text-sm text-muted-foreground">‹{{ draft.fragment }}›</p>

      <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Was soll geschehen?">
        <button
          v-for="option in OPS"
          :key="option.op"
          type="button"
          role="radio"
          :aria-checked="draft.op === option.op"
          class="min-h-11 rounded-md border px-3 text-sm"
          :class="draft.op === option.op ? 'border-primary bg-primary/10 font-medium' : ''"
          @click="setOp(option.op)"
        >
          {{ opLabel(option.op) }}
        </button>
      </div>

      <template v-if="draft.op === 'UPDATE' && after">
        <label
          v-if="selected?.before.kind === 'SHIPMENT' && selected.before.shipmentType === 'EXPECTED'"
          class="flex min-h-11 items-center gap-2 text-sm"
        >
          <input
            type="checkbox"
            class="size-5"
            :checked="draft.changes.ready === true"
            @change="edit({ ready: ($event.target as HTMLInputElement).checked ? true : null })"
          />
          Liegt bereit
        </label>

        <div class="min-w-0 space-y-1">
          <label :for="fieldId('title')" class="text-xs text-muted-foreground">
            {{ after.kind === 'ITEM' ? 'Name' : 'Titel' }}
          </label>
          <input
            :id="fieldId('title')"
            :value="after.title"
            :class="INPUT"
            maxlength="500"
            @change="edit({ title: textOrNull($event) })"
          />
        </div>

        <!-- Termin -->
        <template v-if="after.kind === 'EVENT'">
          <!-- Tag über die volle Breite: auf 375 px wäre ein Drittel für «07.12.2026» zu schmal. -->
          <div class="grid grid-cols-2 gap-2">
            <div class="col-span-2 min-w-0 space-y-1">
              <label :for="fieldId('date')" class="text-xs text-muted-foreground">Tag</label>
              <input
                :id="fieldId('date')"
                type="date"
                :value="after.date"
                :class="INPUT"
                @change="edit({ date: dateOrNull($event) })"
              />
            </div>
            <template v-if="!after.allDay">
              <div class="min-w-0 space-y-1">
                <label :for="fieldId('start')" class="text-xs text-muted-foreground">Von</label>
                <input
                  :id="fieldId('start')"
                  type="time"
                  :value="after.startTime ?? ''"
                  :class="INPUT"
                  @change="edit({ startTime: textOrNull($event) })"
                />
              </div>
              <div class="min-w-0 space-y-1">
                <label :for="fieldId('end')" class="text-xs text-muted-foreground">Bis</label>
                <input
                  :id="fieldId('end')"
                  data-ask-field="endTime"
                  type="time"
                  :value="after.endTime ?? ''"
                  :class="INPUT"
                  @change="edit({ endTime: textOrNull($event) })"
                />
              </div>
            </template>
          </div>
          <!-- Ort aus der Liste oder freier Text (Paket D1); leer = bleibt. -->
          <div class="min-w-0 space-y-1" data-ask-field="location" @focusout="commitPlace">
            <label :for="fieldId('location')" class="text-xs text-muted-foreground">Ort</label>
            <PlaceCombo
              :id="fieldId('location')"
              v-model:location="placeText"
              v-model:place-id="placeLink"
              placeholder="leer = bleibt"
            />
          </div>
        </template>

        <!-- Aufgabe -->
        <template v-else-if="after.kind === 'TASK'">
          <div class="grid grid-cols-2 gap-2">
            <div class="min-w-0 space-y-1">
              <label :for="fieldId('from')" class="text-xs text-muted-foreground">ab</label>
              <input
                :id="fieldId('from')"
                type="date"
                :value="after.fromDate ?? ''"
                :class="INPUT"
                @change="edit({ fromDate: dateOrNull($event) })"
              />
            </div>
            <div class="min-w-0 space-y-1">
              <label :for="fieldId('due')" class="text-xs text-muted-foreground">bis</label>
              <input
                :id="fieldId('due')"
                type="date"
                :value="after.dueDate ?? ''"
                :class="INPUT"
                @change="edit({ dueDate: dateOrNull($event) })"
              />
            </div>
          </div>
          <div class="min-w-0 space-y-1">
            <span :id="fieldId('places-label')" class="text-xs text-muted-foreground">Orte</span>
            <DictationPlacesField
              :id="fieldId('places')"
              data-ask-field="shops removePlaces"
              :aria-labelledby="fieldId('places-label')"
              :model-value="taskPlaceRefs"
              :shops="shops"
              :names="beforePlaceNames"
              @update:model-value="editTaskPlaces"
            />
          </div>
          <DictationStepsField
            label="Neue Schritte"
            :model-value="stepRows"
            @update:model-value="editSteps"
          />
        </template>

        <!-- Besorgung -->
        <div v-else-if="after.kind === 'ITEM'" class="grid grid-cols-2 gap-2">
          <div class="min-w-0 space-y-1">
            <label :for="fieldId('quantity')" class="text-xs text-muted-foreground">Menge</label>
            <input
              :id="fieldId('quantity')"
              :value="after.quantity ?? ''"
              :class="INPUT"
              maxlength="50"
              placeholder="leer = bleibt"
              @change="edit({ quantity: textOrNull($event) })"
            />
          </div>
          <div class="min-w-0 space-y-1">
            <label :for="fieldId('needed')" class="text-xs text-muted-foreground">
              benötigt bis
            </label>
            <input
              :id="fieldId('needed')"
              type="date"
              :value="after.neededBy ?? ''"
              :class="INPUT"
              @change="edit({ neededBy: dateOrNull($event) })"
            />
          </div>
          <div class="col-span-2 min-w-0 space-y-1">
            <label :for="fieldId('shop')" class="text-xs text-muted-foreground">Ort</label>
            <select
              :id="fieldId('shop')"
              data-ask-field="shops removePlaces"
              :value="shopSelectValue()"
              :class="INPUT"
              @change="editShop"
            >
              <option value="" disabled>Ort wählen</option>
              <option v-if="draft.changes.shops?.[0]?.kind === 'NEW'" value="new">
                {{ draft.changes.shops[0].newShop }} ·
                {{ draft.changes.shops[0].online ? 'neuer Online-Ort' : 'neuer Ort' }}
              </option>
              <option v-for="shop in shops" :key="shop.id" :value="`id:${shop.id}`">
                {{ shop.name }}
              </option>
            </select>
          </div>
        </div>

        <!-- Sendung -->
        <div v-else-if="after.kind === 'SHIPMENT'" class="grid grid-cols-2 gap-2">
          <div
            v-if="after.shipmentType === 'EXPECTED' || after.shipmentType === 'READY'"
            class="min-w-0 space-y-1"
          >
            <label :for="fieldId('expected')" class="text-xs text-muted-foreground">
              erwartet
            </label>
            <input
              :id="fieldId('expected')"
              type="date"
              :value="after.expectedOn ?? ''"
              :class="INPUT"
              @change="edit({ expectedOn: dateOrNull($event) })"
            />
          </div>
          <div
            v-if="after.shipmentType === 'EXPECTED' || after.shipmentType === 'READY'"
            class="min-w-0 space-y-1"
          >
            <label :for="fieldId('until')" class="text-xs text-muted-foreground">
              abholen bis
            </label>
            <input
              :id="fieldId('until')"
              type="date"
              :value="after.pickupUntil ?? ''"
              :class="INPUT"
              @change="edit({ pickupUntil: dateOrNull($event) })"
            />
          </div>
          <div v-else class="min-w-0 space-y-1">
            <label :for="fieldId('send')" class="text-xs text-muted-foreground">
              abgeben bis
            </label>
            <input
              :id="fieldId('send')"
              type="date"
              :value="after.sendBy ?? ''"
              :class="INPUT"
              @change="edit({ sendBy: dateOrNull($event) })"
            />
          </div>
          <!-- Händler und Ort nur, wenn sie sich ändern sollen: Ziel von «andere» bei Mehrdeutigem. -->
          <div
            v-for="place in shipmentPlaces"
            :key="place.field"
            class="col-span-2 min-w-0 space-y-1"
          >
            <label :for="fieldId(place.field)" class="text-xs text-muted-foreground">
              {{ place.label }}
            </label>
            <select
              :id="fieldId(place.field)"
              :data-ask-field="place.field"
              :value="place.value"
              :class="INPUT"
              @change="editShipmentPlace(place.field, $event)"
            >
              <option v-if="place.unlisted" value="" disabled>{{ place.unlisted }}</option>
              <option v-for="shop in place.shops" :key="shop.id" :value="shop.id">
                {{ shop.name }}
              </option>
            </select>
          </div>
          <div class="col-span-2 min-w-0 space-y-1">
            <label :for="fieldId('tracking')" class="text-xs text-muted-foreground">
              Sendungsnummer
            </label>
            <input
              :id="fieldId('tracking')"
              :value="after.tracking ?? ''"
              :class="INPUT"
              maxlength="2000"
              placeholder="leer = bleibt"
              @change="edit({ tracking: textOrNull($event) })"
            />
          </div>
        </div>

        <div class="min-w-0 space-y-1">
          <label :for="fieldId('note')" class="text-xs text-muted-foreground">
            Notiz ergänzen
          </label>
          <input
            :id="fieldId('note')"
            :value="draft.changes.noteAppend ?? ''"
            :class="INPUT"
            maxlength="2000"
            @change="edit({ noteAppend: textOrNull($event) })"
          />
        </div>
      </template>

      <!-- Noch keine Aufgabe gewählt: Die Punkte lassen sich trotzdem schon bearbeiten. -->
      <DictationStepsField
        v-else-if="draft.op === 'UPDATE' && draft.targetKind === 'TASK'"
        label="Neue Schritte"
        :model-value="stepRows"
        @update:model-value="editSteps"
      />

      <div class="flex flex-wrap items-center gap-2">
        <Button v-if="selected" type="button" variant="outline" size="sm" @click="openInPlanner">
          Ansehen
        </Button>
        <Button
          v-if="!offersNewTask"
          type="button"
          variant="outline"
          size="sm"
          :aria-expanded="newKindOpen"
          @click="newKindOpen = !newKindOpen"
        >
          Stattdessen neu anlegen
        </Button>
        <Button
          v-if="steps.length > 0"
          type="button"
          variant="outline"
          size="sm"
          @click="dictation.separateSteps(card.entryId)"
        >
          Als eigene Aufgaben
        </Button>
        <Button type="button" variant="ghost" size="sm" @click="dictation.hide(card.entryId)">
          <X class="size-4" aria-hidden="true" />
          Entfernen
        </Button>
      </div>
      <DictationKindPicker
        v-if="newKindOpen && !offersNewTask"
        current="UNTYPED"
        @pick="createInstead"
      />
    </div>

    <!-- Kein Kandidat: entfernen oder neu anlegen, auch ohne Aufklappen -->
    <div v-else-if="noTarget" class="flex flex-wrap items-center gap-2">
      <p v-if="draft.fragment" class="w-full text-xs text-muted-foreground">
        ‹{{ draft.fragment }}›
      </p>
      <Button
        v-if="!offersNewTask"
        type="button"
        variant="outline"
        size="sm"
        :aria-expanded="newKindOpen"
        @click="newKindOpen = !newKindOpen"
      >
        Stattdessen neu anlegen
      </Button>
      <Button type="button" variant="ghost" size="sm" @click="dictation.hide(card.entryId)">
        <X class="size-4" aria-hidden="true" />
        Entfernen
      </Button>
      <DictationKindPicker
        v-if="newKindOpen && !offersNewTask"
        current="UNTYPED"
        @pick="createInstead"
      />
    </div>
    <details v-else-if="draft.fragment" class="text-xs text-muted-foreground">
      <summary class="min-h-11 cursor-pointer py-3.5">Satzteil und Gründe</summary>
      <p>‹{{ draft.fragment }}›</p>
      <ul v-if="redFlags.length + yellowFlags.length > 0" class="mt-1 list-disc pl-4">
        <li v-for="flag in [...redFlags, ...yellowFlags]" :key="`${flag.field}-${flag.code}`">
          {{ reasonOf(flag) }}
        </li>
      </ul>
    </details>
  </article>
</template>
