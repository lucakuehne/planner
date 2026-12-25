<script setup lang="ts">
import type { TemplateDto } from '@planner/shared'
import { computed, ref, useId } from 'vue'
import { ApiError } from '@/api/client'
import {
  useCreateTemplate,
  useDeleteTemplate,
  useTemplates,
  useUpdateTemplate,
} from '@/api/queries'
import FormField from '@/components/FormField.vue'
import PlaceCombo from '@/components/place/PlaceCombo.vue'
import PlacePicker from '@/components/place/PlacePicker.vue'
import TagPicker from '@/components/TagPicker.vue'
import TemplateStepList from '@/components/template/TemplateStepList.vue'
import { TAGS_ENABLED } from '@/lib/features'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import Input from '@/components/ui/Input.vue'
import { EVENT_STATUS_LABELS } from '@/composables/useFormat'
import { useModalFocus } from '@/composables/useModalFocus'
import {
  describeTemplate,
  eventFormToPayload,
  eventTemplateToForm,
  taskFormToPayload,
  taskTemplateToForm,
  templatePlaces,
  withTemplatePlaces,
  type EventTemplateEditorForm,
  type TaskTemplateFormPart,
  type TemplatePlaces,
} from '@/composables/useTemplates'
import { FIELD_LABELS } from '@/lib/completeness'
import { templateStepCount } from '@/lib/template-steps'

/**
 * Vorlagen verwalten.
 *
 * Eine Vorlage befüllt **ein** Objekt vor — hier stehen genau die Felder, die
 * sie tragen darf. Feste Daten und Uhrzeiten fehlen absichtlich: die setzt,
 * wer das Objekt anlegt. Bei Terminen tritt die **Länge** an ihre Stelle.
 *
 * Schritte zeigt der Editor nur an. Geändert werden sie an einer Aufgabe, die
 * man unter demselben Namen wieder als Vorlage speichert.
 */
const templates = useTemplates()
const createTemplate = useCreateTemplate()
const updateTemplate = useUpdateTemplate()
const deleteTemplate = useDeleteTemplate()

const groups = computed(() => {
  const all = templates.data.value ?? []
  return [
    {
      entityType: 'TASK' as const,
      label: 'Aufgaben',
      items: all.filter((t) => t.entityType === 'TASK'),
    },
    {
      entityType: 'EVENT' as const,
      label: 'Termine',
      items: all.filter((t) => t.entityType === 'EVENT'),
    },
  ]
})

interface Draft {
  id?: string
  entityType: 'TASK' | 'EVENT'
  name: string
  task: TaskTemplateFormPart
  event: EventTemplateEditorForm
  /** Orte (Aufgabe: mögliche Orte, Termin: Ort aus der Liste) und «Nicht nötig». */
  places: TemplatePlaces
  /** Der gespeicherte Stand — damit Werte ohne Editorfeld erhalten bleiben. */
  original: Record<string, unknown>
  /** Die Vorlage selbst, wenn sie Schritte trägt. */
  withSteps: TemplateDto | null
}

const draft = ref<Draft | null>(null)
const TASK_MARKS = ['DURATION', 'DEADLINE', 'PLACE'] as const
/** Der Editor: Fokus hinein beim Öffnen, Tab im Kreis, zurück beim Schliessen. */
const editor = ref<HTMLElement | null>(null)
useModalFocus(editor)
const editorHeadingId = useId()
const error = ref('')
const confirmDeleteId = ref<string | null>(null)

function open(entityType: 'TASK' | 'EVENT', template: TemplateDto | null = null): void {
  error.value = ''
  const payload = (template?.items[0]?.payload ?? {}) as Record<string, unknown>
  draft.value = {
    ...(template ? { id: template.id } : {}),
    entityType,
    name: template?.name ?? '',
    task: taskTemplateToForm(payload),
    event: eventTemplateToForm(payload),
    places: templatePlaces(payload),
    original: payload,
    withSteps: template && templateStepCount(template) > 0 ? template : null,
  }
}

async function submit(): Promise<void> {
  const current = draft.value
  if (!current) return
  error.value = ''
  const payload = withTemplatePlaces(
    current.entityType === 'TASK'
      ? taskFormToPayload(current.task, current.original)
      : eventFormToPayload(current.event, current.original),
    current.entityType,
    current.places,
  )
  const head = { name: current.name.trim(), payload }

  try {
    if (current.id) await updateTemplate.mutateAsync({ id: current.id, body: head })
    else await createTemplate.mutateAsync({ ...head, entityType: current.entityType })
    draft.value = null
  } catch (caught) {
    error.value =
      caught instanceof ApiError
        ? (caught.fieldErrors.name ?? caught.message)
        : 'Die Vorlage konnte nicht gespeichert werden.'
  }
}

async function remove(id: string): Promise<void> {
  error.value = ''
  try {
    await deleteTemplate.mutateAsync(id)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das Löschen hat nicht geklappt.'
  } finally {
    confirmDeleteId.value = null
  }
}
</script>

<template>
  <section class="space-y-3">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 class="text-lg font-medium">Vorlagen</h2>
        <p class="text-sm text-muted-foreground">
          Halb ausgefüllte Formulare für eine Aufgabe oder einen Termin — im Dialog über „Aus
          Vorlage" wählbar. Ohne feste Daten: die setzt, wer das Objekt anlegt.
        </p>
      </div>
      <div class="flex gap-2">
        <Button size="sm" variant="outline" @click="open('TASK')">Aufgaben-Vorlage</Button>
        <Button size="sm" variant="outline" @click="open('EVENT')">Termin-Vorlage</Button>
      </div>
    </div>

    <Alert v-if="error && !draft" variant="destructive">{{ error }}</Alert>

    <p
      v-if="templates.isSuccess.value && (templates.data.value ?? []).length === 0"
      class="text-sm text-muted-foreground"
    >
      Noch keine Vorlagen. Eine entsteht auch direkt aus einer bestehenden Aufgabe oder einem Termin
      — im Dialog über „Als Vorlage speichern".
    </p>

    <template v-for="group in groups" :key="group.entityType">
      <div v-if="group.items.length" class="space-y-1.5">
        <h3 class="text-sm font-medium text-muted-foreground">{{ group.label }}</h3>
        <Card>
          <div
            v-for="template in group.items"
            :key="template.id"
            class="flex flex-wrap items-center gap-2 border-b px-3 py-2.5 last:border-b-0"
            data-testid="template-row"
          >
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium">{{ template.name }}</p>
              <p class="break-words text-xs text-muted-foreground">
                {{ describeTemplate(template) }}
              </p>
            </div>
            <Button size="sm" variant="ghost" @click="open(template.entityType, template)">
              Bearbeiten
            </Button>
            <Button
              v-if="confirmDeleteId !== template.id"
              size="sm"
              variant="ghost"
              class="text-destructive"
              @click="confirmDeleteId = template.id"
            >
              Löschen
            </Button>
            <template v-else>
              <span class="text-sm text-muted-foreground">
                Wirklich löschen?
                <template v-if="templateStepCount(template) > 0">
                  Bestehende Aufgaben behalten ihre Schritte, neue Wiederholungen kommen ohne.
                </template>
              </span>
              <Button
                size="sm"
                variant="destructive"
                :loading="deleteTemplate.isPending.value"
                @click="remove(template.id)"
              >
                Ja
              </Button>
              <Button size="sm" variant="ghost" @click="confirmDeleteId = null">Nein</Button>
            </template>
          </div>
        </Card>
      </div>
    </template>

    <!-- ── Editor ───────────────────────────────────────────────────────── -->
    <div
      v-if="draft"
      ref="editor"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 focus:outline-none sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="editorHeadingId"
      tabindex="-1"
      @click.self="draft = null"
    >
      <div
        class="max-h-dvh w-full max-w-xl overflow-y-auto rounded-t-xl border bg-card p-6 shadow-lg sm:rounded-xl max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:p-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <h2 :id="editorHeadingId" class="mb-4 text-lg font-semibold">
          {{
            draft.id
              ? 'Vorlage bearbeiten'
              : draft.entityType === 'TASK'
                ? 'Neue Aufgaben-Vorlage'
                : 'Neue Termin-Vorlage'
          }}
        </h2>

        <form class="space-y-4" novalidate @submit.prevent="submit">
          <Alert v-if="error" variant="destructive">{{ error }}</Alert>

          <FormField id="templateName" label="Name der Vorlage">
            <Input id="templateName" v-model="draft.name" autofocus />
          </FormField>

          <p class="text-xs text-muted-foreground">
            Leere Felder bleiben leer — die Vorlage überschreibt dort nichts.
          </p>

          <!-- Aufgabe -->
          <template v-if="draft.entityType === 'TASK'">
            <FormField id="templateTitle" label="Titel">
              <Input id="templateTitle" v-model="draft.task.title" />
            </FormField>
            <div class="grid gap-4 sm:grid-cols-2">
              <FormField id="templateDuration" label="Voraussichtliche Dauer (Minuten)">
                <Input
                  id="templateDuration"
                  v-model="draft.task.estimatedDurationMinutes"
                  type="number"
                  min="1"
                />
              </FormField>
            </div>
            <FormField id="templatePlaces" label="Orte">
              <PlacePicker id="templatePlaces" v-model="draft.places.placeIds" />
            </FormField>
            <fieldset class="space-y-1">
              <legend class="text-sm font-medium">Nicht nötig (nicht nachfragen)</legend>
              <div class="flex flex-wrap gap-x-4 gap-y-1">
                <label
                  v-for="mark in TASK_MARKS"
                  :key="mark"
                  class="flex min-h-11 items-center gap-2 text-sm sm:min-h-0"
                >
                  <input
                    v-model="draft.places.notNeeded"
                    type="checkbox"
                    :value="mark"
                    class="size-4"
                  />
                  {{ FIELD_LABELS[mark] }}
                </label>
              </div>
            </fieldset>
            <FormField v-if="TAGS_ENABLED" id="templateTags" label="Tags">
              <TagPicker v-model="draft.task.tagIds" />
            </FormField>
            <FormField id="templateDescription" label="Beschreibung">
              <textarea
                id="templateDescription"
                v-model="draft.task.descriptionMd"
                rows="3"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </FormField>
            <TemplateStepList v-if="draft.withSteps" :template="draft.withSteps" heading="Schritte">
              <p class="text-xs text-muted-foreground">
                Schritte änderst du so: Vorlage anwenden, Aufgabe anpassen, als Vorlage speichern
                und überschreiben.
              </p>
            </TemplateStepList>
          </template>

          <!-- Termin -->
          <template v-else>
            <FormField id="templateTitle" label="Titel">
              <Input id="templateTitle" v-model="draft.event.title" />
            </FormField>
            <FormField id="templateLocation" label="Ort">
              <PlaceCombo
                id="templateLocation"
                v-model:location="draft.event.location"
                v-model:place-id="draft.places.placeId"
                placeholder="z.B. Coiffeur Meier oder bei Anna"
              />
            </FormField>
            <label class="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
              <input
                v-model="draft.places.notNeeded"
                type="checkbox"
                value="PLACE"
                class="size-4"
              />
              Ort nicht nötig (nicht nachfragen)
            </label>
            <label class="flex items-center gap-2 text-sm">
              <input v-model="draft.event.isAllDay" type="checkbox" class="size-4" />
              Ganztägig
            </label>
            <div v-if="!draft.event.isAllDay" class="grid gap-4 sm:grid-cols-3">
              <FormField id="templateEventDuration" label="Dauer (Min.)">
                <Input
                  id="templateEventDuration"
                  v-model="draft.event.durationMinutes"
                  type="number"
                  min="1"
                />
              </FormField>
              <FormField id="templateTravelBefore" label="Reisezeit davor">
                <Input
                  id="templateTravelBefore"
                  v-model="draft.event.travelBeforeMinutes"
                  type="number"
                  min="0"
                />
              </FormField>
              <FormField id="templateTravelAfter" label="Reisezeit danach">
                <Input
                  id="templateTravelAfter"
                  v-model="draft.event.travelAfterMinutes"
                  type="number"
                  min="0"
                />
              </FormField>
            </div>
            <label v-else class="flex items-center gap-2 text-sm">
              <input v-model="draft.event.blocksCapacity" type="checkbox" class="size-4" />
              Abwesenheit (keine Arbeitszeit an diesen Tagen)
            </label>
            <FormField id="templateStatus" label="Status">
              <select
                id="templateStatus"
                v-model="draft.event.status"
                class="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="PLANNED">{{ EVENT_STATUS_LABELS.PLANNED }}</option>
                <option value="PROVISIONAL">{{ EVENT_STATUS_LABELS.PROVISIONAL }}</option>
              </select>
            </FormField>
            <FormField v-if="TAGS_ENABLED" id="templateEventTags" label="Tags">
              <TagPicker v-model="draft.event.tagIds" />
            </FormField>
            <FormField id="templateEventDescription" label="Beschreibung">
              <textarea
                id="templateEventDescription"
                v-model="draft.event.descriptionMd"
                rows="3"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </FormField>
          </template>

          <div class="flex justify-end gap-2">
            <Button type="button" variant="ghost" @click="draft = null">Abbrechen</Button>
            <Button
              type="submit"
              :loading="createTemplate.isPending.value || updateTemplate.isPending.value"
            >
              Speichern
            </Button>
          </div>
        </form>
      </div>
    </div>
  </section>
</template>
