<script setup lang="ts">
import { stepsToTemplate, type TaskDto } from '@planner/shared'
import { LayoutTemplate } from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import { ApiError } from '@/api/client'
import { useSubtasks, useTemplateFromEntity } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { finePointer } from '@/composables/useModalFocus'
import { stepCount } from '@/lib/steps'
import { templateLossText, templateSavedText, templateStepCount } from '@/lib/template-steps'

/**
 * „Als Vorlage speichern" für ein bestehendes Objekt.
 *
 * Nimmt den **gespeicherten** Stand, nicht das, was gerade im Formular
 * steht: der Server liest das Objekt selbst. Übernommen wird nur, was eine
 * Vorlage tragen darf — ohne feste Zeiten, aus Beginn und Ende wird die Länge.
 * Steht im Formular Ungespeichertes, sagt es das (`unsaved`).
 *
 * Eine Aufgabe gibt ihre Schritte mit. Welche Abhängigkeiten dabei wegfallen,
 * steht vor dem Speichern da. Ist der Name vergeben, lässt sich die bestehende
 * Vorlage überschreiben; so führt man sie nach.
 */
const props = defineProps<{
  entityType: 'TASK' | 'EVENT'
  entityId: string
  suggestedName: string
  /** Bei einer Aufgabe: sie selbst, für ihre Schritte und die Wiederholung. */
  task?: TaskDto | null
  /** Im Formular steht Ungespeichertes, das der Vorlage fehlen würde. */
  unsaved?: boolean
}>()

const fromEntity = useTemplateFromEntity()
const root = ref<HTMLElement | null>(null)
const open = ref(false)
const name = ref('')
const message = ref('')
const failed = ref(false)

const hasSteps = computed(() => (props.task?.subtaskCount ?? 0) > 0)
const subtasks = useSubtasks(() => (open.value && hasSteps.value ? props.entityId : null))
/** Solange die Schritte laden, liesse sich ein Verlust nicht nennen. */
const loadingSteps = computed(() => hasSteps.value && !subtasks.data.value)
const converted = computed(() => stepsToTemplate(hasSteps.value ? (subtasks.data.value ?? []) : []))
const stepTotal = computed(() => converted.value.steps.length)
const lossText = computed(() => templateLossText(converted.value.losses))

/** Die Vorlage, die schon so heisst. */
const conflict = ref<{ id: string; stepCount: number; name: string } | null>(null)
/** Schritte, die beim Überschreiben ersatzlos verschwänden. */
const droppedSteps = computed(() => (stepTotal.value === 0 ? (conflict.value?.stepCount ?? 0) : 0))

/** Ins Namensfeld nur mit Maus oder Trackpad: Auf dem Telefon ginge die Tastatur auf. */
async function showForm(): Promise<void> {
  await nextTick()
  if (finePointer()) root.value?.querySelector<HTMLInputElement>('input')?.focus()
  root.value?.scrollIntoView({ block: 'nearest' })
}

async function openForm(): Promise<void> {
  if (!open.value) {
    name.value = props.suggestedName
    message.value = ''
    failed.value = false
    conflict.value = null
    open.value = true
  }
  await showForm()
}

/**
 * Schliesst das Formular. Der gedrückte Knopf verschwindet dabei; ging der
 * Fokus mit ihm verloren, steht er danach auf «Als Vorlage speichern».
 */
async function closeForm(): Promise<void> {
  open.value = false
  conflict.value = null
  await nextTick()
  if (document.activeElement === document.body) {
    root.value?.querySelector('button')?.focus({ preventScroll: true })
  }
}

async function otherName(): Promise<void> {
  conflict.value = null
  await showForm()
}

async function save(replaceTemplateId?: string): Promise<void> {
  if (loadingSteps.value || fromEntity.isPending.value) return
  message.value = ''
  failed.value = false
  const wanted = name.value.trim()
  try {
    const template = await fromEntity.mutateAsync({
      entityType: props.entityType,
      entityId: props.entityId,
      name: wanted,
      ...(replaceTemplateId ? { replaceTemplateId } : {}),
    })
    message.value = templateSavedText(template.name, templateStepCount(template), props.task)
    await closeForm()
  } catch (error) {
    if (error instanceof ApiError && error.code === 'TEMPLATE_NAME_TAKEN' && error.takenTemplate) {
      conflict.value = { ...error.takenTemplate, name: wanted }
      return
    }
    conflict.value = null
    failed.value = true
    message.value =
      error instanceof ApiError
        ? (error.fieldErrors.name ?? error.message)
        : 'Das hat nicht geklappt.'
  }
}

defineExpose({ openForm })
</script>

<template>
  <div
    ref="root"
    class="flex max-w-full scroll-my-4 flex-wrap items-center justify-end gap-2"
    :class="open ? 'w-full' : ''"
  >
    <form
      v-if="open"
      class="flex w-full flex-wrap items-center justify-end gap-2"
      data-testid="save-as-template"
      @submit.prevent="conflict ? undefined : save()"
    >
      <Input
        v-model="name"
        class="h-8 text-sm md:w-44 pointer-coarse:h-11"
        aria-label="Name der Vorlage"
        placeholder="Name der Vorlage"
        :disabled="conflict !== null"
      />
      <template v-if="!conflict">
        <Button
          type="submit"
          size="sm"
          class="pointer-coarse:h-11"
          :disabled="loadingSteps"
          :loading="fromEntity.isPending.value"
        >
          Speichern
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          class="pointer-coarse:h-11"
          @click="closeForm"
        >
          Abbrechen
        </Button>
      </template>
      <div
        v-if="unsaved || stepTotal > 0 || lossText || subtasks.isError.value"
        class="w-full space-y-1 break-words text-right text-xs text-muted-foreground"
      >
        <p v-if="unsaved" data-testid="template-unsaved">
          Ungespeicherte Änderungen im Formular kommen nicht in die Vorlage.
        </p>
        <p v-if="stepTotal > 0">
          Mit {{ stepTotal === 1 ? '1 Schritt' : `${stepTotal} Schritten` }}.
        </p>
        <p v-if="lossText" data-testid="template-losses">{{ lossText }}</p>
        <p v-if="loadingSteps && subtasks.isError.value" class="text-destructive">
          Die Schritte konnten nicht geladen werden.
        </p>
      </div>
      <!-- Der Name ist vergeben: überschreiben oder umbenennen. -->
      <div
        v-if="conflict"
        class="flex w-full flex-wrap items-center justify-end gap-2"
        role="alert"
        data-testid="template-name-taken"
      >
        <p class="min-w-0 break-words text-sm">
          Die Vorlage «{{ conflict.name }}» gibt es schon.
          <template v-if="droppedSteps > 0">
            Beim Überschreiben {{ droppedSteps === 1 ? 'fällt ihr' : 'fallen ihre' }}
            {{ stepCount(droppedSteps) }} weg.
          </template>
        </p>
        <Button
          size="sm"
          variant="outline"
          class="pointer-coarse:h-11"
          :loading="fromEntity.isPending.value"
          @click="save(conflict.id)"
        >
          Überschreiben
        </Button>
        <Button size="sm" variant="ghost" class="pointer-coarse:h-11" @click="otherName">
          Anderer Name
        </Button>
      </div>
    </form>
    <button
      v-else
      type="button"
      class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground max-md:min-h-11 pointer-coarse:min-h-11"
      @click="openForm"
    >
      <LayoutTemplate class="size-4" aria-hidden="true" />
      Als Vorlage speichern
    </button>
    <p
      v-if="message"
      class="w-full text-right text-xs"
      :class="failed ? 'text-destructive' : 'text-muted-foreground'"
      role="status"
    >
      {{ message }}
    </p>
  </div>
</template>
