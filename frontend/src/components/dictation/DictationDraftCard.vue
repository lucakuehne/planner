<script setup lang="ts">
import {
  DICTATION_FLAG_TEXTS,
  canRestoreChange,
  formatDictationDay,
  type DictationExistingDuplicate,
  type DictationFlag,
  type DictationFlagField,
  type DictationShopRef,
  type PlainDate,
  type ShopDto,
  type TagDto,
} from '@planner/shared'
import { Check, CircleHelp, Copy, Info, ListPlus, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import { useCardAsks } from '@/composables/useCardAsks'
import { injectDictation } from '@/composables/useDictation'
import { formatDuration } from '@/composables/useFormat'
import type { DictationCard } from '@/lib/dictation-drafts'
import { DICTATION_KIND_LABELS, hintText, isCommittableKind } from '@/lib/dictation-review'
import { addableTarget } from '@/lib/dictation-steps'
import { TAGS_ENABLED } from '@/lib/features'
import DictationCardEditor from './DictationCardEditor.vue'
import DictationChangeCard from './DictationChangeCard.vue'
import DictationStepLines from './DictationStepLines.vue'
import DictationTemplateChoice from './DictationTemplateChoice.vue'
import DictationKindPicker, { KIND_ICONS } from './DictationKindPicker.vue'
import DictationQuestionRow from './DictationQuestionRow.vue'

/**
 * Eine Karte der Prüfliste.
 *
 * Zeile 1: die Art als Symbol (Tipp → Art wechseln) bzw. rot «Art wählen»,
 * der Titel, rechts der Haken mit grosser Trefferfläche. Zeile 2: die
 * erkannten Felder als Marken; unsichere gelb mit
 * «?», ungültige rot mit «!» (nie nur Farbe), ein Tipp zeigt den Grund.
 * Darunter Rückfragen mit Antwortknöpfen (`useCardAsks`); was sie fragen,
 * steht nicht nochmals als Marke da.
 * Dann die Schritte, oder bei einer Aufgabe ohne Schritte die passende Vorlage.
 * Darunter grau: mögliches Duplikat, Hinweise, «kommt wieder auf die Liste»,
 * die geplante Abhol- bzw. Abgabe-Aufgabe; eingeklappt Satzteil und Gründe.
 *
 * Eine Änderungskarte (Bestehendes ändern, `docs/spec-diktat-aendern.md`)
 * zeigt `DictationChangeCard`. Eine alte Hinweiskarte (Entscheid 23,
 * abgelöst) hat keinen Haken und lässt sich nur ausblenden; sie wird nie
 * gesendet.
 */
const props = defineProps<{
  card: DictationCard
  shops: ShopDto[]
  tags: TagDto[]
  today: PlainDate
  /** Die Karte ist zum Bearbeiten geöffnet. */
  open: boolean
}>()
const emit = defineEmits<{
  toggleOpen: []
  details: []
  /** Zweites Argument (nur Änderungskarten): eigene Überschrift der Vorschau. */
  showDuplicate: [DictationExistingDuplicate, string?]
  jumpTo: [string]
  /** Eine Rückfrage wurde beantwortet: der Satz für Vorleser. */
  answered: [string]
}>()

const dictation = injectDictation()
const pickerOpen = ref(false)
const activeChip = ref<string | null>(null)

const draft = computed(() => props.card.draft)

const root = ref<HTMLElement | null>(null)
const asks = useCardAsks({
  card: () => props.card,
  title: () => props.card.draft.title,
  shops: () => props.shops,
  open: () => props.open,
  root,
  toggleOpen: () => emit('toggleOpen'),
  answered: (text) => emit('answered', text),
})
const rows = asks.rows
/** «Was ist das?» steht da und ersetzt den Knopf «Art wählen». */
const asksKind = computed(() => rows.value.some((ask) => ask.id === 'KIND'))
/** «Als eigene Aufgaben» zurücknehmen: der Titel der ursprünglichen Aufgabe. */
const rejoinTitle = computed(() =>
  props.card.splitFrom ? dictation.rejoinOffer(props.card.entryId) : null,
)

/**
 * Die vorgeschlagene Vorlage. Hat die Karte ein Duplikat und keinen Haken, geht
 * es zuerst um dieses; mit Haken ist entschieden, dass eine neue Aufgabe entsteht.
 */
const template = computed(() => {
  const { draft, checked } = props.card
  if (draft.kind !== 'TASK' || !draft.template || draft.steps.length > 0) return null
  if (draft.duplicate !== null && !checked) return null
  return { draft, choice: draft.template }
})
/** Die Aufgabe gibt es schon: Punkte und Orte lassen sich dort anhängen. */
const addable = computed(() => addableTarget(props.card) !== null && template.value === null)
const adding = computed(() => dictation.adding.value.has(props.card.entryId))
/** «Zurück zur Änderung» nur, solange dort noch etwas zu ändern bliebe. */
const restorable = computed(() =>
  canRestoreChange(props.card, { today: props.today, shops: props.shops }),
)

/** Ein Wort je Feld, für Marken ohne eigenen Wert («! Ende»). */
const FIELD_WORDS: Record<DictationFlagField, string> = {
  card: 'Karte',
  kind: 'Art',
  title: 'Titel',
  description: 'Beschreibung',
  note: 'Notiz',
  fromDate: 'ab',
  dueDate: 'bis',
  estimatedMinutes: 'Dauer',
  tags: 'Tags',
  allDay: 'ganztägig',
  date: 'Datum',
  endDate: 'Enddatum',
  startTime: 'Beginn',
  endTime: 'Ende',
  location: 'Ort',
  busy: 'belegt',
  quantity: 'Menge',
  neededBy: 'bis',
  shops: 'Ort',
  places: 'Orte',
  steps: 'Schritte',
  shipmentType: 'Sendungsart',
  merchant: 'Händler',
  pickupPlace: 'Abholort',
  expectedOn: 'erwartet',
  pickupUntil: 'abholen bis',
  sendBy: 'aufgeben bis',
  tracking: 'Sendungsnr.',
  target: 'Eintrag',
  op: 'Operation',
}

const SHIPMENT_TYPE_LABELS = {
  EXPECTED: 'Erwartet',
  READY: 'Liegt bereit',
  RETURN: 'Rücksendung',
  SEND: 'Verschicken',
} as const

interface Chip {
  key: string
  prefix?: string
  label: string
  /** Die Entwurfsfelder, deren Marken an dieser Marke hängen. */
  fields: DictationFlagField[]
  tone?: 'new'
  flags: DictationFlag[]
}

const day = (date: PlainDate) => formatDictationDay(date, props.today)

/** Ort eines Termins: verknüpft «· aus der Liste», ein Online-Ort «· online». */
function eventPlaceLabel(location: string, placeId: string | null): string {
  if (!placeId) return location
  const shop = props.shops.find((entry) => entry.id === placeId)
  if (!shop) return location
  return shop.kind === 'ONLINE' ? `${location} · online` : `${location} · aus der Liste`
}

function shopLabel(ref: DictationShopRef): { label: string; tone?: 'new' } {
  switch (ref.kind) {
    case 'MATCH': {
      const shop = props.shops.find((entry) => entry.id === ref.shopId)
      if (!shop) return { label: 'Ort gelöscht' }
      return { label: shop.kind === 'ONLINE' ? `${shop.name} · online` : shop.name }
    }
    case 'NEW':
      return {
        label: `${ref.newShop} · ${ref.online ? 'neuer Online-Ort' : 'neuer Ort'}`,
        tone: 'new',
      }
    case 'AMBIGUOUS':
      return { label: ref.query }
  }
}

/** Ohne sichtbare Tags (`lib/features.ts`) keine Tag-Marken und keine Gründe dazu. */
function tagNames(tagIds: readonly string[]): string[] {
  if (!TAGS_ENABLED) return []
  return tagIds
    .map((tagId) => props.tags.find((tag) => tag.id === tagId)?.name)
    .filter((name): name is string => Boolean(name))
}

/** Die Wertmarken der Art, noch ohne Gründe. */
function valueChips(): Chip[] {
  const d = draft.value
  const chips: Chip[] = []
  const push = (chip: Omit<Chip, 'flags'>) => chips.push({ ...chip, flags: [] })
  switch (d.kind) {
    case 'TASK':
      if (d.fromDate && d.dueDate && d.fromDate === d.dueDate) {
        push({ key: 'on', prefix: 'am', label: day(d.dueDate), fields: ['fromDate', 'dueDate'] })
      } else {
        if (d.fromDate)
          push({ key: 'from', prefix: 'ab', label: day(d.fromDate), fields: ['fromDate'] })
        if (d.dueDate)
          push({ key: 'due', prefix: 'bis', label: day(d.dueDate), fields: ['dueDate'] })
      }
      // Mögliche Orte (Paket D1): einer oder mehrere, kein Termin.
      d.places.forEach((place, index) =>
        push({
          key: `place-${index}`,
          prefix: index === 0 ? 'Ort' : 'oder',
          ...shopLabel(place),
          fields: index === 0 ? ['places'] : [],
        }),
      )
      if (d.estimatedMinutes) {
        push({
          key: 'duration',
          prefix: 'Dauer',
          label: formatDuration(d.estimatedMinutes),
          fields: ['estimatedMinutes'],
        })
      }
      tagNames(d.tagIds).forEach((name, index) =>
        push({
          key: `tag-${index}`,
          prefix: 'Tag',
          label: name,
          fields: index === 0 ? ['tags'] : [],
        }),
      )
      break
    case 'EVENT':
      if (d.date) {
        const until = d.endDate && d.endDate !== d.date ? ` bis ${day(d.endDate)}` : ''
        push({
          key: 'date',
          prefix: d.allDay ? 'ganztägig' : undefined,
          label: `${day(d.date)}${d.allDay ? until : ''}`,
          fields: d.allDay ? ['date', 'endDate', 'allDay'] : ['date', 'allDay'],
        })
      }
      if (!d.allDay) {
        if (d.startTime) {
          push({ key: 'start', prefix: 'ab', label: d.startTime, fields: ['startTime'] })
        }
        if (d.endTime) {
          const endDay = d.endDate && d.endDate !== d.date ? `${day(d.endDate)} ` : ''
          push({
            key: 'end',
            prefix: 'bis',
            label: `${endDay}${d.endTime}`,
            fields: ['endTime', 'endDate'],
          })
        }
      }
      // Ein Ort aus der Ortsliste ist verknüpft (Paket D1): «· aus der Liste»; sonst frei.
      if (d.location)
        push({
          key: 'location',
          prefix: 'Ort',
          label: eventPlaceLabel(d.location, d.placeId),
          fields: ['location'],
        })
      if (!d.busy) push({ key: 'busy', label: 'belegt keine Zeit', fields: ['busy'] })
      tagNames(d.tagIds).forEach((name, index) =>
        push({
          key: `tag-${index}`,
          prefix: 'Tag',
          label: name,
          fields: index === 0 ? ['tags'] : [],
        }),
      )
      break
    case 'ITEM':
      if (d.quantity)
        push({ key: 'quantity', prefix: 'Menge', label: d.quantity, fields: ['quantity'] })
      d.shops.forEach((shop, index) =>
        push({
          key: `shop-${index}`,
          prefix: index === 0 ? 'Ort' : 'auch',
          ...shopLabel(shop),
          fields: index === 0 ? ['shops'] : [],
        }),
      )
      if (d.neededBy)
        push({ key: 'needed', prefix: 'bis', label: day(d.neededBy), fields: ['neededBy'] })
      break
    case 'SHIPMENT':
      if (d.shipmentType) {
        push({
          key: 'type',
          prefix: 'Art',
          label: SHIPMENT_TYPE_LABELS[d.shipmentType],
          fields: ['shipmentType'],
        })
      }
      if (d.merchant)
        push({ key: 'merchant', prefix: 'Händler', ...shopLabel(d.merchant), fields: ['merchant'] })
      if (d.pickupPlace) {
        push({
          key: 'place',
          prefix: d.shipmentType === 'READY' ? 'Abholen bei' : 'Abgeben bei',
          ...shopLabel(d.pickupPlace),
          fields: ['pickupPlace'],
        })
      }
      if (d.expectedOn)
        push({
          key: 'expected',
          prefix: 'erwartet',
          label: day(d.expectedOn),
          fields: ['expectedOn'],
        })
      if (d.pickupUntil) {
        push({
          key: 'until',
          prefix: 'abholen bis',
          label: day(d.pickupUntil),
          fields: ['pickupUntil'],
        })
      }
      if (d.sendBy)
        push({ key: 'send', prefix: 'aufgeben bis', label: day(d.sendBy), fields: ['sendBy'] })
      if (d.tracking)
        push({ key: 'tracking', prefix: 'Sendungsnr.', label: d.tracking, fields: ['tracking'] })
      break
  }
  return chips
}

/** Wertmarken samt Gründen; Gründe ohne eigene Marke bekommen eine Marke mit dem Feldwort. */
const chips = computed<Chip[]>(() => {
  const d = draft.value
  if (d.kind === 'CHANGE_NOTICE') return []
  const list = valueChips()
  const extra = new Map<DictationFlagField, Chip>()
  for (const flag of visibleFlags(d.flags)) {
    if (asks.covered(flag)) continue
    const target = list.find((chip) => chip.fields.includes(flag.field))
    if (target) {
      target.flags.push(flag)
      continue
    }
    const own = extra.get(flag.field) ?? {
      key: `flag-${flag.field}`,
      label: FIELD_WORDS[flag.field],
      fields: [flag.field],
      flags: [],
    }
    own.flags.push(flag)
    extra.set(flag.field, own)
  }
  return [...extra.values(), ...list]
})

function visibleFlags(flags: readonly DictationFlag[]): DictationFlag[] {
  return TAGS_ENABLED ? [...flags] : flags.filter((flag) => flag.field !== 'tags')
}

function levelOf(chip: Chip): 'red' | 'yellow' | null {
  if (chip.flags.some((flag) => flag.level !== 'UNSURE')) return 'red'
  return chip.flags.length > 0 ? 'yellow' : null
}

function reasonOf(flag: DictationFlag): string {
  return flag.detail
    ? `${DICTATION_FLAG_TEXTS[flag.code]} (${flag.detail})`
    : DICTATION_FLAG_TEXTS[flag.code]
}

const activeReasons = computed(() => {
  const chip = chips.value.find((candidate) => candidate.key === activeChip.value)
  return chip ? chip.flags.map(reasonOf).join(' · ') : null
})

const allReasons = computed(() =>
  draft.value.kind === 'CHANGE_NOTICE' ? [] : visibleFlags(draft.value.flags).map(reasonOf),
)

/** Der erste rote Grund, den nicht schon eine Rückfrage nennt. */
const firstRedReason = computed(() => {
  if (draft.value.kind === 'CHANGE_NOTICE') return null
  const flag = draft.value.flags.find(
    (candidate) => candidate.level !== 'UNSURE' && !asks.covered(candidate),
  )
  return flag ? reasonOf(flag) : null
})

/** Graue Zeilen unter den Marken. */
const hints = computed(() => {
  const d = draft.value
  if (d.kind === 'CHANGE_NOTICE') return []
  const kind = isCommittableKind(d.kind) ? d.kind : null
  const lines = d.hints.map((hint) => hintText(hint, kind))
  if (d.kind === 'ITEM' && d.relist) lines.push('kommt wieder auf die Liste')
  if (d.kind === 'SHIPMENT' && d.planTask) {
    lines.push(d.shipmentType === 'READY' ? 'legt Abhol-Aufgabe an' : 'legt Abgabe-Aufgabe an')
  }
  return lines
})

const templateGone = computed(
  () =>
    draft.value.kind === 'TASK' && draft.value.hints.some((hint) => hint.code === 'TEMPLATE_GONE'),
)
const errands = computed(() =>
  dictation.errands.value.get(props.card.entryId)?.map((errand) => errand.title),
)

const duplicate = computed(() =>
  draft.value.kind === 'CHANGE_NOTICE' ? null : draft.value.duplicate,
)

function toggleChip(chip: Chip): void {
  if (chip.flags.length === 0) return
  activeChip.value = activeChip.value === chip.key ? null : chip.key
}

function pick(kind: Parameters<typeof dictation.switchKind>[1]): void {
  pickerOpen.value = false
  dictation.switchKind(props.card.entryId, kind)
}

const CHIP_TONES = {
  red: 'border-destructive/60 bg-destructive/10 text-destructive',
  yellow: 'border-warning bg-warning/15 text-foreground',
  plain: 'border-border bg-muted text-foreground',
  new: 'border-dashed border-primary/60 text-primary',
} as const

function chipClass(chip: Chip): string {
  const level = levelOf(chip)
  if (level) return CHIP_TONES[level]
  return chip.tone === 'new' ? CHIP_TONES.new : CHIP_TONES.plain
}
</script>

<template>
  <!-- Hinweiskarte: Änderungswunsch an Bestehendem -->
  <article
    v-if="draft.kind === 'CHANGE_NOTICE'"
    :id="`dictation-card-${card.entryId}`"
    class="flex scroll-mt-4 gap-3 rounded-lg border border-dashed bg-muted/40 p-3"
  >
    <Info class="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <div class="min-w-0 flex-1 space-y-1 text-sm">
      <p>Ältere Hinweiskarte: bitte den Text neu aufteilen oder im Planer ändern.</p>
      <p class="font-medium">{{ draft.title }}</p>
      <p v-if="draft.fragment" class="text-muted-foreground">‹{{ draft.fragment }}›</p>
    </div>
    <button
      type="button"
      class="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent"
      aria-label="Ausblenden"
      @click="dictation.hide(card.entryId)"
    >
      <X class="size-5" aria-hidden="true" />
    </button>
  </article>

  <DictationChangeCard
    v-else-if="draft.kind === 'CHANGE'"
    :card="{ ...card, draft }"
    :shops="shops"
    :today="today"
    :open="open"
    @toggle-open="emit('toggleOpen')"
    @show-duplicate="(duplicate, heading) => emit('showDuplicate', duplicate, heading)"
    @answered="emit('answered', $event)"
  />

  <article
    v-else
    :id="`dictation-card-${card.entryId}`"
    ref="root"
    class="scroll-mt-4 space-y-2 rounded-lg border bg-card p-3"
    :class="[
      (card.checked && firstRedReason) || card.lastError ? 'border-destructive/60' : '',
      card.lostCheck ? 'border-warning' : '',
    ]"
  >
    <!-- Zeile 1: Art, Titel, Haken -->
    <div class="flex items-start gap-2">
      <span
        v-if="asksKind"
        class="flex size-11 shrink-0 items-center justify-center rounded-md border text-muted-foreground"
        aria-hidden="true"
      >
        <CircleHelp class="size-5" />
      </span>
      <button
        v-else-if="draft.kind === 'UNTYPED'"
        type="button"
        class="flex min-h-11 shrink-0 items-center gap-1 rounded-md border border-destructive/60 bg-destructive/10 px-2 text-sm font-medium text-destructive"
        :aria-expanded="pickerOpen"
        @click="pickerOpen = !pickerOpen"
      >
        <span aria-hidden="true">!</span> Art wählen
      </button>
      <button
        v-else
        type="button"
        class="flex size-11 shrink-0 items-center justify-center rounded-md border hover:bg-accent"
        :aria-label="`Art: ${DICTATION_KIND_LABELS[draft.kind]}, wechseln`"
        :aria-expanded="pickerOpen"
        @click="pickerOpen = !pickerOpen"
      >
        <component :is="KIND_ICONS[draft.kind]" class="size-5" aria-hidden="true" />
      </button>

      <button
        type="button"
        class="min-h-11 min-w-0 flex-1 py-2 text-left font-medium"
        data-card-title
        :aria-expanded="open"
        @click="emit('toggleOpen')"
      >
        <span v-if="draft.title" class="break-words">{{ draft.title }}</span>
        <span v-else class="text-muted-foreground">
          {{ draft.kind === 'SHIPMENT' ? 'Sendung (Titel wird gebildet)' : 'ohne Titel' }}
        </span>
      </button>

      <button
        type="button"
        role="checkbox"
        :aria-checked="card.checked"
        :aria-label="`${draft.title || 'Karte'} übernehmen`"
        class="flex size-11 shrink-0 items-center justify-center"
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

    <DictationKindPicker v-if="pickerOpen && !asksKind" :current="draft.kind" @pick="pick" />

    <!-- Zeile 2: Marken -->
    <ul v-if="chips.length > 0" class="flex flex-wrap gap-1.5" aria-label="Erkannt">
      <li v-for="chip in chips" :key="chip.key">
        <!--
          Eine Marke mit Grund ist ein Knopf; die Trefferfläche ist über ein
          unsichtbares Pseudoelement 44 px hoch, ohne die Zeile aufzublähen.
        -->
        <button
          v-if="chip.flags.length > 0"
          type="button"
          class="relative inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-xs before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-['']"
          :class="chipClass(chip)"
          :aria-expanded="activeChip === chip.key"
          @click="toggleChip(chip)"
        >
          <template v-if="levelOf(chip) === 'red'">
            <span class="font-bold" aria-hidden="true">!</span>
            <span class="sr-only">ungültig:</span>
          </template>
          <template v-else-if="levelOf(chip) === 'yellow'">
            <span class="font-bold" aria-hidden="true">?</span>
            <span class="sr-only">unsicher:</span>
          </template>
          <span v-if="chip.prefix" class="text-muted-foreground">{{ chip.prefix }}</span>
          <span class="truncate">{{ chip.label }}</span>
        </button>
        <span
          v-else
          class="inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-xs"
          :class="chipClass(chip)"
        >
          <span v-if="chip.prefix" class="text-muted-foreground">{{ chip.prefix }}</span>
          <span class="truncate">{{ chip.label }}</span>
        </span>
      </li>
    </ul>
    <p v-if="activeReasons" class="text-xs" role="status">{{ activeReasons }}</p>

    <DictationQuestionRow
      v-for="ask in rows"
      :key="ask.id"
      :ask="ask"
      :card-title="draft.title"
      :disabled="asks.disabled.value"
      @answer="asks.answer(ask, $event)"
      @other="asks.other(ask)"
    />

    <!--
      Schritte; aufgeklappt zeigt sie der Editor. Ein Tipp öffnet die Karte wie
      der Titel; für Tastatur und Vorlesen bleibt der Titel der Knopf dazu.
    -->
    <DictationStepLines
      v-if="draft.kind === 'TASK' && draft.steps.length > 0 && !open"
      class="cursor-pointer"
      :draft="draft"
      :errands="errands"
      data-testid="dictation-card-steps"
      @click="emit('toggleOpen')"
    />

    <DictationTemplateChoice
      v-if="template"
      :choice="template.choice"
      :draft="template.draft"
      :shops="shops"
      @use="dictation.useTemplate(card.entryId, $event)"
    />

    <Button
      v-if="addable"
      type="button"
      variant="outline"
      class="h-auto min-h-11 max-w-full min-w-0 py-2 text-left whitespace-normal max-md:h-auto"
      data-testid="dictation-add-to-task"
      :loading="adding"
      @click="dictation.addToExisting(card.entryId)"
    >
      <ListPlus v-if="!adding" class="size-4 shrink-0" aria-hidden="true" />
      <span class="min-w-0 break-words">Zu «{{ draft.title }}» hinzufügen</span>
    </Button>

    <!-- Graue Hinweise -->
    <div class="space-y-1 text-xs text-muted-foreground">
      <button
        v-if="duplicate?.source === 'EXISTING'"
        type="button"
        class="flex min-h-11 items-center gap-1.5 text-left underline-offset-2 hover:underline"
        @click="emit('showDuplicate', duplicate)"
      >
        <Copy class="size-3.5 shrink-0" aria-hidden="true" />
        <span>Mögliches Duplikat von: {{ duplicate.label }}</span>
      </button>
      <button
        v-else-if="duplicate?.source === 'IN_DICTATION'"
        type="button"
        class="flex min-h-11 items-center gap-1.5 text-left underline-offset-2 hover:underline"
        @click="emit('jumpTo', duplicate.firstEntryId)"
      >
        <Copy class="size-3.5 shrink-0" aria-hidden="true" />
        <span>zweimal genannt</span>
      </button>
      <p v-for="line in hints" :key="line">{{ line }}</p>
      <!-- Fiel die Vorlage weg, steht der Grund schon bei den Hinweisen. -->
      <p v-if="card.lostCheck && !templateGone" class="text-foreground">
        Haken entfernt: inzwischen gibt es einen gleichen Eintrag.
      </p>
      <button
        v-if="rejoinTitle !== null"
        type="button"
        class="block min-h-11 max-w-full text-left break-words underline underline-offset-2"
        data-testid="dictation-rejoin"
        @click="dictation.rejoinSteps(card.entryId)"
      >
        Wieder als Schritte von «{{ rejoinTitle }}» zusammenfassen
      </button>
      <button
        v-if="restorable"
        type="button"
        class="block min-h-11 text-left underline underline-offset-2"
        @click="dictation.restoreChange(card.entryId)"
      >
        Zurück zur Änderung
      </button>
    </div>

    <p v-if="card.lastError" class="text-sm text-destructive" role="alert">
      Nicht gespeichert: {{ card.lastError.message }}
    </p>
    <p v-else-if="card.checked && firstRedReason" class="text-sm text-destructive">
      Wird nicht übernommen: {{ firstRedReason }}
    </p>

    <DictationCardEditor v-if="open" :card="card" :shops="shops" @details="emit('details')" />
    <details
      v-else-if="draft.fragment || allReasons.length > 0"
      class="text-xs text-muted-foreground"
    >
      <summary class="min-h-11 cursor-pointer py-3.5">Satzteil und Gründe</summary>
      <p v-if="draft.fragment">‹{{ draft.fragment }}›</p>
      <ul v-if="allReasons.length > 0" class="mt-1 list-disc pl-4">
        <li v-for="reason in allReasons" :key="reason">{{ reason }}</li>
      </ul>
    </details>
  </article>
</template>
