<script setup lang="ts">
import type { StatusCategory, StatusRef, StatusSetDto, TagDto } from '@planner/shared'
import {
  DICTATION_MODEL_LABELS,
  mapStatusByCategory,
  NEUTRAL_COLOR,
  STATUS_CATEGORIES,
  validateStatusSet,
} from '@planner/shared'
import { computed, reactive, ref, watch } from 'vue'
import { ApiError } from '@/api/client'
import {
  useCreateTag,
  useCurrentWorkspace,
  useDeleteTag,
  useDictationStatus,
  useDictationVoiceStatus,
  useRenameWorkspace,
  useSaveStatusSet,
  useStatusSet,
  useTags,
  useUpdateTag,
} from '@/api/queries'
import CapacityEditor from '@/components/CapacityEditor.vue'
import FormField from '@/components/FormField.vue'
import DictationSamplesSettings from '@/components/dictation/DictationSamplesSettings.vue'
import BriefingSettings from '@/components/notifications/BriefingSettings.vue'
import StepReadySettings from '@/components/notifications/StepReadySettings.vue'
import PlacesEditor from '@/components/procurement/PlacesEditor.vue'
import TemplateSettings from '@/components/template/TemplateSettings.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import Input from '@/components/ui/Input.vue'
import { STATUS_CATEGORY_LABELS } from '@/composables/useFormat'
import { DEVICE_PLATFORM, DICTATION_PLATFORM_HINTS } from '@/lib/dictation-platform'
import { TAGS_ENABLED } from '@/lib/features'
import { formatClock, voiceUsageLine } from '@/lib/dictation-voice'

/**
 * Stammdaten des Mandanten: Name, Arbeitszeit, Tags, Vorlagen und Status.
 *
 * Alles wird selten angefasst, muss aber erreichbar sein — ein Tippfehler in
 * einem Tag ist sonst dauerhaft, und das Status-Set liesse sich sonst nur bei
 * der Einrichtung festlegen.
 *
 * Wer im Mandanten nur lesen darf, sieht alles, aber ohne Knöpfe: der Server
 * lehnte jede Änderung ohnehin ab, und ein Knopf, der immer scheitert, ist
 * schlechter als keiner.
 */

/** Vorschlagsfarben für Tags; die native Farbwahl daneben erlaubt jede andere. */
const PALETTE = [
  NEUTRAL_COLOR,
  '#EF4444',
  '#F97316',
  '#EAB308',
  '#22C55E',
  '#14B8A6',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
]

const ROLE_LABELS: Record<string, string> = {
  OWNER: 'Inhaber',
  MEMBER: 'Mitglied',
  VIEWER: 'Nur lesen',
}

/**
 * Fehler je Abschnitt statt einer Meldung oben auf der Seite: die Seite ist
 * lang, und eine Meldung ausserhalb des Blickfelds sieht aus wie ein Knopf,
 * der nichts tut.
 */
const errors = reactive({ workspace: '', tags: '', statuses: '' })
type Section = keyof typeof errors

async function run(section: Section, action: () => Promise<unknown>): Promise<boolean> {
  errors[section] = ''
  try {
    await action()
    return true
  } catch (caught) {
    errors[section] = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
    return false
  }
}

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement).value
}

// ── Mandant ──────────────────────────────────────────────────────────────────

const workspace = useCurrentWorkspace()
const renameWorkspace = useRenameWorkspace()

// Solange die Rolle nicht feststeht, lieber nichts anbieten als einen Knopf,
// der gleich wieder verschwindet.
const canWrite = computed(() => {
  const role = workspace.data.value?.role
  return role !== undefined && role !== 'VIEWER'
})

// ── Diktat (nur Anzeige) ─────────────────────────────────────────────────────

const dictationStatus = useDictationStatus()
const dictationLine = computed(() => {
  const status = dictationStatus.data.value
  if (!status) return null
  return status.enabled
    ? `Aktiv · ${DICTATION_MODEL_LABELS[status.model]} · heute ${status.usedToday} von ${status.dailyLimit}`
    : 'Nicht eingerichtet: kein Schlüssel hinterlegt'
})
/** Wie man auf diesem Gerät diktiert (`docs/spec-diktat-geraete-stufe2.md`, A.4). */
const dictationHint = DICTATION_PLATFORM_HINTS[DEVICE_PLATFORM]

/** Diktat mit Mikrofon (Deepgram; `docs/spec-diktat-stimme.md`, 8.2). */
const voiceStatus = useDictationVoiceStatus()
const voiceEnabled = computed(() => voiceStatus.data.value?.enabled === true)
const voiceText = computed(() => {
  const status = voiceStatus.data.value
  if (!status?.enabled) return null
  const perRecording = formatVoiceMinutes(status.maxSeconds)
  const perDay = Math.round(status.dailySeconds / 60)
  return (
    'Mit dem Mikrofon-Knopf im Textfeld erkennt Deepgram deine Sprache live. Ton und Text ' +
    'gehen direkt von deinem Gerät zu Deepgram, werden dort nicht gespeichert und nicht zum Training ' +
    'benutzt; die Namen deiner Orte und Tags gehen als Stichwörter mit. Eine Aufnahme dauert ' +
    `höchstens ${perRecording}, zusammen höchstens ${perDay} Minuten am Tag. Die ` +
    'Diktierfunktion deines Geräts geht weiterhin.'
  )
})
const voiceLine = computed(() => {
  const status = voiceStatus.data.value
  return status?.enabled ? voiceUsageLine(status) : null
})
/** «5 Minuten», «1 Minute», «1:30 Minuten». */
function formatVoiceMinutes(seconds: number): string {
  const minutes = seconds / 60
  if (!Number.isInteger(minutes)) return `${formatClock(seconds)} Minuten`
  return minutes === 1 ? '1 Minute' : `${minutes} Minuten`
}

const workspaceName = ref('')
const workspaceSaved = ref(false)
watch(
  () => workspace.data.value?.name,
  (name) => {
    workspaceName.value = name ?? ''
  },
  { immediate: true },
)
const workspaceNameChanged = computed(() => {
  const next = workspaceName.value.trim()
  return next !== '' && next !== workspace.data.value?.name
})

async function submitWorkspaceName(): Promise<void> {
  if (!workspaceNameChanged.value) return
  workspaceSaved.value = false
  workspaceSaved.value = await run('workspace', () =>
    renameWorkspace.mutateAsync(workspaceName.value.trim()),
  )
}

// ── Tags ─────────────────────────────────────────────────────────────────────

const tags = useTags(TAGS_ENABLED)
const createTag = useCreateTag()
const updateTag = useUpdateTag()
const deleteTag = useDeleteTag()

const newTagName = ref('')
/** `null` heisst: der Server vergibt die nächste Farbe seiner Reihe. */
const newTagColor = ref<string | null>(null)
const editingTagId = ref<string | null>(null)
const editingTagName = ref('')
const confirmingDeleteId = ref<string | null>(null)

async function addTag(): Promise<void> {
  const name = newTagName.value.trim()
  if (!name) return
  const ok = await run('tags', () =>
    createTag.mutateAsync({ name, ...(newTagColor.value ? { color: newTagColor.value } : {}) }),
  )
  if (ok) {
    newTagName.value = ''
    newTagColor.value = null
  }
}

function startRename(tag: TagDto): void {
  confirmingDeleteId.value = null
  editingTagId.value = tag.id
  editingTagName.value = tag.name
}

async function renameTag(): Promise<void> {
  const id = editingTagId.value
  const name = editingTagName.value.trim()
  if (!id || !name) return
  const ok = await run('tags', () => updateTag.mutateAsync({ id, body: { name } }))
  if (ok) editingTagId.value = null
}

async function recolorTag(tag: TagDto, color: string): Promise<void> {
  if (tag.color.toLowerCase() === color.toLowerCase()) return
  await run('tags', () => updateTag.mutateAsync({ id: tag.id, body: { color } }))
}

async function removeTag(tag: TagDto): Promise<void> {
  const ok = await run('tags', () => deleteTag.mutateAsync(tag.id))
  if (ok) confirmingDeleteId.value = null
}

// ── Status ───────────────────────────────────────────────────────────────────

const statusSet = useStatusSet()
const saveStatusSet = useSaveStatusSet()

type StatusDraft = {
  /** Nur für Vues Schlüssel — neue Status haben noch keine Id. */
  key: string
  id?: string
  name: string
  color: string
  category: StatusCategory
}

let nextKey = 0
const draft = ref<StatusDraft[]>([])
const statusSaved = ref(false)

function toDraft(set: StatusSetDto): StatusDraft[] {
  return [...set.statuses]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((status) => ({
      key: status.id,
      id: status.id,
      name: status.name,
      color: status.color,
      category: status.category,
    }))
}

/** Vergleichbare Form — ohne den Schlüssel, der nur für Vue da ist. */
function fingerprint(list: readonly Omit<StatusDraft, 'key'>[]): string {
  return JSON.stringify(
    list.map(({ id, name, color, category }) => [id ?? null, name.trim(), color, category]),
  )
}

const dirty = computed(() =>
  statusSet.data.value
    ? fingerprint(draft.value) !== fingerprint(toDraft(statusSet.data.value))
    : false,
)

/*
 * Der Entwurf folgt dem Server nur, solange niemand daran arbeitet. Sonst
 * risse ein Live-Ereignis (jemand ändert anderswo eine Aufgabe, alles wird
 * neu geladen) die halb fertige Bearbeitung unter den Fingern weg.
 */
watch(
  () => statusSet.data.value,
  (set, previous) => {
    if (!set) return
    if (previous && fingerprint(draft.value) !== fingerprint(toDraft(previous))) return
    draft.value = toDraft(set)
  },
  { immediate: true },
)

function addStatus(): void {
  statusSaved.value = false
  draft.value.push({ key: `neu-${nextKey++}`, name: 'Neu', color: NEUTRAL_COLOR, category: 'OPEN' })
}

function moveStatus(index: number, delta: number): void {
  const target = index + delta
  if (target < 0 || target >= draft.value.length) return
  const [item] = draft.value.splice(index, 1)
  draft.value.splice(target, 0, item!)
}

function resetStatuses(): void {
  if (statusSet.data.value) draft.value = toDraft(statusSet.data.value)
  errors.statuses = ''
}

/** Der Entwurf in der Form, die `mapStatusByCategory` erwartet. */
const draftRefs = computed<StatusRef[]>(() =>
  draft.value.map((status, index) => ({
    id: status.id ?? status.key,
    name: status.name.trim() || 'Neu',
    category: status.category,
    sortOrder: index,
  })),
)

/**
 * Was beim Speichern umzieht.
 *
 * Der Server setzt Aufgaben eines entfernten Status auf den ersten
 * verbleibenden derselben Kategorie — dieselbe Abbildung läuft hier vorab,
 * damit vor dem Speichern dasteht, wohin die Aufgaben wandern. Gibt es keinen
 * Status derselben Kategorie mehr, ist das keine stille Nebensache: dann
 * ändert sich auch, was „erledigt" oder „blockiert" an diesen Aufgaben heisst.
 */
const removals = computed(() => {
  const server = statusSet.data.value?.statuses ?? []
  const keptIds = new Set(draft.value.map((status) => status.id).filter(Boolean))
  const remaining = draftRefs.value
  if (remaining.length === 0) return []
  return server
    .filter((status) => !keptIds.has(status.id))
    .map((status) => {
      const mapped = mapStatusByCategory(status, remaining)
      return {
        name: status.name,
        category: status.category,
        target: mapped.status.name,
        exact: mapped.exact,
      }
    })
})

const problems = computed(() => {
  const list = validateStatusSet(draft.value)
  if (draft.value.some((status) => !status.name.trim())) {
    list.push('Jeder Status braucht einen Namen.')
  }
  const names = draft.value.map((status) => status.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) list.push('Jeder Name darf nur einmal vorkommen.')
  return list
})

async function submitStatuses(): Promise<void> {
  const set = statusSet.data.value
  if (!set || problems.value.length) return
  statusSaved.value = false
  const ok = await run('statuses', async () => {
    const saved = await saveStatusSet.mutateAsync({
      // Es gibt genau ein Set; sein Name erscheint nirgends und bleibt.
      name: set.name,
      statuses: draft.value.map((status) => ({
        ...(status.id ? { id: status.id } : {}),
        name: status.name.trim(),
        color: status.color,
        category: status.category,
      })),
    })
    draft.value = toDraft(saved)
  })
  statusSaved.value = ok
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-8 px-4 py-6 sm:py-10">
    <h1 class="text-2xl font-semibold tracking-tight">Einstellungen</h1>

    <!-- ── Mandant ──────────────────────────────────────────────────────── -->
    <section id="mandant" class="scroll-mt-4 space-y-3">
      <div>
        <h2 class="text-lg font-medium">Mandant</h2>
        <p class="text-sm text-muted-foreground">
          Dein Datenbereich: Aufgaben, Termine, Tags, Status, Arbeitszeit, Regeln und Vorlagen
          gehören zu ihm und mischen sich nie mit denen anderer.
        </p>
      </div>
      <Card class="space-y-3 p-3">
        <p v-if="workspace.isPending.value" class="text-sm text-muted-foreground">Wird geladen …</p>
        <template v-else-if="workspace.data.value">
          <form class="flex flex-wrap items-end gap-2" @submit.prevent="submitWorkspaceName">
            <FormField id="mandant-name" label="Name" class="min-w-52 flex-1">
              <Input
                id="mandant-name"
                v-model="workspaceName"
                :disabled="!canWrite"
                autocomplete="off"
                @update:model-value="workspaceSaved = false"
              />
            </FormField>
            <Button
              v-if="canWrite"
              type="submit"
              :disabled="!workspaceNameChanged"
              :loading="renameWorkspace.isPending.value"
            >
              Speichern
            </Button>
          </form>
          <p class="text-xs text-muted-foreground">
            Deine Rolle: {{ ROLE_LABELS[workspace.data.value.role] ?? workspace.data.value.role }} ·
            Zeitzone {{ workspace.data.value.timezone }}
            <template v-if="!canWrite"> — du darfst in diesem Mandanten nur lesen. </template>
          </p>
          <p v-if="workspaceSaved" class="text-xs text-muted-foreground">Gespeichert.</p>
          <p v-if="errors.workspace" class="text-sm text-destructive">{{ errors.workspace }}</p>
        </template>
      </Card>
    </section>

    <!-- ── Kapazität ────────────────────────────────────────────────────── -->
    <section class="space-y-3">
      <div>
        <h2 class="text-lg font-medium">Arbeitszeit</h2>
        <p class="text-sm text-muted-foreground">
          Die Grundlage der Überlastungswarnung. Termine und Zeitblöcke werden dagegen gerechnet —
          die <strong>Vereinigungsmenge</strong>, nicht die Summe: zwei überlappende Termine belegen
          nicht die Summe ihrer Dauern.
        </p>
      </div>
      <Card class="p-3">
        <CapacityEditor :readonly="!canWrite" />
      </Card>
    </section>

    <!-- ── Benachrichtigungen ───────────────────────────────────────────── -->
    <section class="space-y-3">
      <div>
        <h2 class="text-lg font-medium">Benachrichtigungen</h2>
        <p class="text-sm text-muted-foreground">
          Erinnerungen stellst du am Termin und an der Aufgabe ein. Alles erscheint in der Anwendung
          — es wird nichts per E-Mail oder Push versendet.
        </p>
      </div>
      <Card class="space-y-4 p-3">
        <BriefingSettings />
        <StepReadySettings />
      </Card>
    </section>

    <!-- ── Erfassen ─────────────────────────────────────────────────────── -->
    <section id="diktat" class="scroll-mt-4 space-y-3">
      <div>
        <h2 class="text-lg font-medium">Erfassen</h2>
        <p class="text-sm text-muted-foreground">
          Alles in einem Zug sagen oder schreiben: bei schmalem Bildschirm (Telefon hochkant) über
          den runden Knopf (Reiter «Sprechen»), sonst über «+ Neu».
          <template v-if="voiceText">{{ voiceText }}</template>
          Claude teilt den Text in Aufgaben, Termine, Besorgungen und Sendungen auf, und du prüfst,
          bevor etwas angelegt wird. Ohne Empfang merkt sich die App den Text und teilt ihn auf,
          sobald sie wieder Empfang hat, solange sie offen ist. Den Schlüssel und das Tageslimit
          legt die
          <code>.env</code> auf dem Server fest.
        </p>
      </div>
      <Card class="p-3 text-sm">
        <p v-if="dictationLine">{{ dictationLine }}</p>
        <p v-else-if="dictationStatus.isError.value" class="text-muted-foreground">
          Der Stand lässt sich gerade nicht abrufen.
        </p>
        <p v-else class="text-muted-foreground">Wird geladen …</p>
        <p v-if="voiceLine" class="mt-1">{{ voiceLine }}</p>
        <p class="mt-2">Auf diesem Gerät: {{ dictationHint }}</p>
        <p class="mt-1 text-xs text-muted-foreground">
          <template v-if="voiceEnabled">Ohne Mikrofon-Knopf: </template>Die Spracherkennung macht
          dein Gerät bzw. dessen Hersteller (Apple, Google, Microsoft), nicht der Planner. Die
          Windows-Spracheingabe nutzt dafür Online-Dienste von Microsoft.
        </p>
      </Card>
      <Card class="p-3">
        <DictationSamplesSettings />
      </Card>
    </section>

    <!-- ── Tags ─────────────────────────────────────────────────────────── -->
    <!-- Zurzeit ausgeblendet (`lib/features.ts`); die Tags selbst bleiben. -->
    <section v-if="TAGS_ENABLED" id="tags" class="scroll-mt-4 space-y-3">
      <div>
        <h2 class="text-lg font-medium">Tags</h2>
        <p class="text-sm text-muted-foreground">
          Die Ordnung des Mandanten — gültig für Aufgaben und Termine. Ein Eintrag trägt die Farbe
          seines ersten Tags (nach Name); ohne Tag bleibt er grau.
        </p>
      </div>

      <Alert v-if="errors.tags" variant="destructive">{{ errors.tags }}</Alert>

      <Card v-if="(tags.data.value ?? []).length">
        <div
          v-for="tag in tags.data.value ?? []"
          :key="tag.id"
          class="flex flex-wrap items-center gap-2 border-b px-3 py-2 last:border-b-0"
        >
          <span
            class="size-2.5 shrink-0 rounded-full"
            :style="{ backgroundColor: tag.color }"
            aria-hidden="true"
          />

          <form
            v-if="editingTagId === tag.id"
            class="flex flex-1 flex-wrap items-center gap-2"
            @submit.prevent="renameTag"
          >
            <Input
              v-model="editingTagName"
              class="h-8 max-w-52 text-sm"
              :aria-label="`Neuer Name für ${tag.name}`"
              autofocus
            />
            <Button type="submit" size="sm" :loading="updateTag.isPending.value">Speichern</Button>
            <Button type="button" size="sm" variant="ghost" @click="editingTagId = null">
              Abbrechen
            </Button>
          </form>

          <div
            v-else-if="confirmingDeleteId === tag.id"
            class="flex flex-1 flex-wrap items-center gap-2"
          >
            <span class="flex-1 text-sm">
              „{{ tag.name }}“ löschen? Er verschwindet von {{ tag.taskCount }} Aufgaben und
              {{ tag.eventCount }} Terminen; diese selbst bleiben.
            </span>
            <Button
              size="sm"
              variant="destructive"
              :loading="deleteTag.isPending.value"
              @click="removeTag(tag)"
            >
              Löschen
            </Button>
            <Button size="sm" variant="ghost" @click="confirmingDeleteId = null">Abbrechen</Button>
          </div>

          <template v-else>
            <span class="min-w-24 flex-1 text-sm">{{ tag.name }}</span>
            <span class="text-xs text-muted-foreground">
              {{ tag.taskCount }} Aufgaben · {{ tag.eventCount }} Termine
            </span>
            <div v-if="canWrite" class="flex flex-wrap items-center gap-1 pointer-coarse:gap-3">
              <button
                v-for="color in PALETTE"
                :key="color"
                type="button"
                class="touch-hit size-4 rounded-full border pointer-coarse:size-8"
                :class="
                  tag.color.toLowerCase() === color.toLowerCase()
                    ? 'border-foreground'
                    : 'border-transparent'
                "
                :style="{ backgroundColor: color }"
                :aria-label="`Farbe ${color}`"
                :aria-pressed="tag.color.toLowerCase() === color.toLowerCase()"
                @click="recolorTag(tag, color)"
              />
              <!-- `change` statt `input`: die native Farbwahl meldet sonst
                   jede Mausbewegung, und jede wäre eine Anfrage. -->
              <input
                type="color"
                :value="tag.color"
                class="size-5 cursor-pointer rounded border bg-transparent p-0"
                :aria-label="`Eigene Farbe für ${tag.name}`"
                @change="recolorTag(tag, inputValue($event))"
              />
            </div>
            <template v-if="canWrite">
              <Button size="sm" variant="ghost" @click="startRename(tag)">Umbenennen</Button>
              <Button
                size="sm"
                variant="ghost"
                class="text-destructive"
                @click="((editingTagId = null), (confirmingDeleteId = tag.id))"
              >
                Löschen
              </Button>
            </template>
          </template>
        </div>
      </Card>
      <p v-else-if="tags.isSuccess.value" class="text-sm text-muted-foreground">Noch keine Tags.</p>

      <form v-if="canWrite" class="space-y-2" @submit.prevent="addTag">
        <div class="flex flex-wrap gap-2">
          <Input
            v-model="newTagName"
            placeholder="Neuer Tag"
            aria-label="Name des neuen Tags"
            class="max-w-64"
          />
          <Button type="submit" :disabled="!newTagName.trim()" :loading="createTag.isPending.value">
            Anlegen
          </Button>
        </div>
        <div
          class="flex flex-wrap items-center gap-1 pointer-coarse:gap-3"
          role="group"
          aria-label="Farbe des neuen Tags"
        >
          <button
            v-for="color in PALETTE"
            :key="color"
            type="button"
            class="touch-hit size-5 rounded-full border-2 pointer-coarse:size-8"
            :class="newTagColor === color ? 'border-foreground' : 'border-transparent'"
            :style="{ backgroundColor: color }"
            :aria-label="`Farbe ${color}`"
            :aria-pressed="newTagColor === color"
            @click="newTagColor = newTagColor === color ? null : color"
          />
          <input
            type="color"
            :value="newTagColor ?? NEUTRAL_COLOR"
            class="size-6 cursor-pointer rounded border bg-transparent p-0"
            aria-label="Eigene Farbe für den neuen Tag"
            @input="newTagColor = inputValue($event)"
          />
          <span class="ml-1 text-xs text-muted-foreground">
            {{ newTagColor ? '' : 'Ohne Wahl kommt die nächste Farbe der Reihe.' }}
          </span>
        </div>
      </form>
    </section>

    <!-- ── Orte ─────────────────────────────────────────────────────────── -->
    <section id="orte" class="scroll-mt-4 space-y-3">
      <div>
        <h2 class="text-lg font-medium">Orte</h2>
        <p class="text-sm text-muted-foreground">
          Wo du etwas besorgst oder erledigst: Läden, Waschstrasse, Post, aber auch Online-Shops.
          Orte <strong>vor Ort</strong> erscheinen bei «Ich bin bei …»; Besorgungen bei
          <strong>Online</strong>-Orten stehen unter «Online bestellen».
        </p>
      </div>
      <Card class="p-3">
        <PlacesEditor />
      </Card>
    </section>

    <!-- ── Vorlagen ─────────────────────────────────────────────────────── -->
    <TemplateSettings />

    <!-- ── Status ───────────────────────────────────────────────────────── -->
    <section id="status" class="scroll-mt-4 space-y-3">
      <div>
        <h2 class="text-lg font-medium">Status</h2>
        <p class="text-sm text-muted-foreground">
          Ein Satz Status für alle Aufgaben des Mandanten. Die <strong>Kategorie</strong> ist
          Pflicht — daran hängen Filter, Sperren und die Spalten im Kanban.
        </p>
      </div>

      <p v-if="statusSet.isPending.value" class="text-sm text-muted-foreground">Wird geladen …</p>

      <Card v-else-if="statusSet.data.value" class="space-y-4 p-3">
        <form class="space-y-4" novalidate @submit.prevent="submitStatuses">
          <ul class="space-y-2">
            <li
              v-for="(status, index) in draft"
              :key="status.key"
              class="flex flex-wrap items-center gap-2"
            >
              <input
                v-model="status.color"
                type="color"
                class="size-8 shrink-0 cursor-pointer rounded border"
                :disabled="!canWrite"
                :aria-label="`Farbe von ${status.name}`"
              />
              <Input
                v-model="status.name"
                class="h-9 max-w-40 text-sm"
                :disabled="!canWrite"
                :aria-label="`Name des Status ${index + 1}`"
              />
              <select
                v-model="status.category"
                class="h-9 rounded-md border border-input bg-background px-2 text-sm"
                :disabled="!canWrite"
                aria-label="Kategorie"
              >
                <option v-for="category in STATUS_CATEGORIES" :key="category" :value="category">
                  {{ STATUS_CATEGORY_LABELS[category] }}
                </option>
              </select>
              <template v-if="canWrite">
                <button
                  type="button"
                  class="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  :disabled="index === 0"
                  :aria-label="`${status.name} nach oben`"
                  @click="moveStatus(index, -1)"
                >
                  ↑
                </button>
                <button
                  type="button"
                  class="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  :disabled="index === draft.length - 1"
                  :aria-label="`${status.name} nach unten`"
                  @click="moveStatus(index, 1)"
                >
                  ↓
                </button>
                <button
                  type="button"
                  class="px-1 text-muted-foreground hover:text-destructive"
                  :aria-label="`${status.name} entfernen`"
                  @click="draft.splice(index, 1)"
                >
                  ×
                </button>
              </template>
            </li>
          </ul>

          <template v-if="canWrite">
            <Button type="button" variant="outline" size="sm" @click="addStatus">
              Status hinzufügen
            </Button>

            <p class="text-xs text-muted-foreground">
              Mindestens ein Status der Kategorie „Offen“ und einer der Kategorie „Erledigt“ sind
              Pflicht. Die Reihenfolge hier ist die Anzeigereihenfolge.
            </p>

            <Alert v-if="removals.length" variant="warning">
              <p class="font-medium">Beim Speichern ziehen Aufgaben um:</p>
              <ul class="mt-1 list-disc space-y-0.5 pl-5">
                <li v-for="removal in removals" :key="removal.name">
                  <template v-if="removal.exact">
                    „{{ removal.name }}“ fällt weg — seine Aufgaben wandern nach „{{
                      removal.target
                    }}“ (ebenfalls {{ STATUS_CATEGORY_LABELS[removal.category] }}).
                  </template>
                  <template v-else>
                    „{{ removal.name }}“ fällt weg, und es bleibt kein Status der Kategorie
                    {{ STATUS_CATEGORY_LABELS[removal.category] }} — seine Aufgaben wandern nach „{{
                      removal.target
                    }}“.
                  </template>
                </li>
              </ul>
            </Alert>

            <Alert v-if="dirty && problems.length" variant="destructive">
              <ul class="list-disc space-y-0.5 pl-5">
                <li v-for="problem in problems" :key="problem">{{ problem }}</li>
              </ul>
            </Alert>
            <Alert v-if="errors.statuses" variant="destructive">{{ errors.statuses }}</Alert>

            <div class="flex flex-wrap items-center justify-end gap-2">
              <span v-if="statusSaved && !dirty" class="mr-auto text-xs text-muted-foreground">
                Gespeichert.
              </span>
              <Button type="button" variant="ghost" :disabled="!dirty" @click="resetStatuses">
                Verwerfen
              </Button>
              <Button
                type="submit"
                :disabled="!dirty || problems.length > 0"
                :loading="saveStatusSet.isPending.value"
              >
                Speichern
              </Button>
            </div>
          </template>
        </form>
      </Card>
    </section>
  </div>
</template>
