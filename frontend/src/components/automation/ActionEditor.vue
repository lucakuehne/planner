<script setup lang="ts">
import type {
  ActionConfig,
  AutomationActionType,
  AutomationEntityType,
  AutomationTrigger,
} from '@planner/shared'
import {
  ACTION_LABELS,
  AUTOMATION_ACTIONS,
  isInteractiveAction,
  isTimeTrigger,
} from '@planner/shared'
import { ArrowDown, ArrowUp, X } from 'lucide-vue-next'
import { computed } from 'vue'
import { useTemplates } from '@/api/queries'
import ActionFieldsEditor from '@/components/automation/ActionFieldsEditor.vue'
import { templateOptionText, templateStepCount } from '@/lib/template-steps'

/**
 * Eine Aktion einer Regel.
 *
 * „Termin vorschlagen" ist die interaktive Aktion: sie legt keinen Termin an,
 * sondern einen Vorschlag, den ein Mensch im gewohnten Dialog bestätigt. Unter
 * einem zeitgesteuerten Auslöser gibt es niemanden, dem er vorgelegt würde —
 * deshalb ist sie dort gesperrt, mit Begründung.
 */
const props = defineProps<{
  modelValue: ActionConfig
  entityType: AutomationEntityType
  trigger: AutomationTrigger
  index: number
  count: number
  error?: string
}>()
const emit = defineEmits<{
  'update:modelValue': [ActionConfig]
  remove: []
  move: [-1 | 1]
}>()

const taskTemplates = useTemplates({ entityType: 'TASK' })
const eventTemplates = useTemplates({ entityType: 'EVENT' })

const blocked = (type: AutomationActionType) =>
  isInteractiveAction(type) && isTimeTrigger(props.trigger)

/** Wohin die Felder dieser Aktion schreiben. */
const fieldTarget = computed<AutomationEntityType>(() => {
  const config = props.modelValue
  if (config.type === 'CREATE_TASK') return 'TASK'
  if (config.type === 'CREATE_EVENT') return 'EVENT'
  if (config.type === 'UPDATE_FIELDS' && config.target === 'PARENT_TASK') return 'TASK'
  return props.entityType
})

function defaults(type: AutomationActionType): ActionConfig {
  switch (type) {
    case 'CREATE_TASK':
      return {
        type,
        templateId: null,
        asSubtaskOfTrigger: false,
        fields: { title: { kind: 'LITERAL', value: '' } },
      }
    case 'CREATE_EVENT':
      return { type, templateId: null, fields: {} }
    case 'UPDATE_FIELDS':
      return { type, target: 'TRIGGER', fields: {} }
    case 'ADD_COMMENT':
      return { type, target: 'TRIGGER', bodyMd: '' }
    case 'NOTIFY':
      return { type, message: '' }
  }
}

function patch(values: Record<string, unknown>): void {
  emit('update:modelValue', { ...props.modelValue, ...values } as ActionConfig)
}

/** Bringt die Vorlage eigene Schritte mit? Schritte gibt es nur eine Ebene tief. */
function templateHasSteps(templateId: string | null | undefined): boolean {
  const template = taskTemplates.data.value?.find((entry) => entry.id === templateId)
  return template !== undefined && templateStepCount(template) > 0
}
const stepsBlocked = computed(
  () =>
    props.modelValue.type === 'CREATE_TASK' &&
    props.entityType === 'TASK' &&
    templateHasSteps(props.modelValue.templateId),
)

/**
 * Vorlage wählen. Die vorbelegte **leere** Titelzeile fällt dabei weg: sie
 * überschriebe den Titel der Vorlage, und der Server wiese die Regel wegen
 * des leeren Titels ab — ein Fehler, den nichts in der Oberfläche erklärt.
 * Bringt die Vorlage Schritte mit, geht «als Schritt …» aus: Beides zusammen
 * lehnt der Server ab.
 */
function chooseTemplate(templateId: string | null): void {
  const config = props.modelValue
  if (config.type !== 'CREATE_TASK' && config.type !== 'CREATE_EVENT') return
  const fields = { ...config.fields }
  const title = fields.title
  if (templateId && title?.kind === 'LITERAL' && String(title.value ?? '').trim() === '') {
    delete fields.title
  }
  const steps = config.type === 'CREATE_TASK' && templateHasSteps(templateId)
  patch({ templateId, fields, ...(steps ? { asSubtaskOfTrigger: false } : {}) })
}

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm'
</script>

<template>
  <div class="space-y-3 rounded-md border p-3" data-testid="action">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-sm text-muted-foreground">{{ index + 1 }}.</span>
      <select
        :value="modelValue.type"
        :class="selectClass"
        aria-label="Aktion"
        @change="
          emit(
            'update:modelValue',
            defaults(($event.target as HTMLSelectElement).value as AutomationActionType),
          )
        "
      >
        <option
          v-for="type in AUTOMATION_ACTIONS"
          :key="type"
          :value="type"
          :disabled="blocked(type)"
        >
          {{ ACTION_LABELS[type]
          }}{{ blocked(type) ? ' (nicht bei zeitgesteuerten Auslösern)' : '' }}
        </option>
      </select>
      <div class="ml-auto flex items-center gap-1">
        <button
          type="button"
          class="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
          :disabled="index === 0"
          aria-label="Nach oben"
          @click="emit('move', -1)"
        >
          <ArrowUp class="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
          :disabled="index === count - 1"
          aria-label="Nach unten"
          @click="emit('move', 1)"
        >
          <ArrowDown class="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="p-1 text-muted-foreground hover:text-destructive disabled:opacity-30"
          :disabled="count === 1"
          aria-label="Aktion entfernen"
          @click="emit('remove')"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Aufgabe anlegen / Termin vorschlagen -->
    <template v-if="modelValue.type === 'CREATE_TASK' || modelValue.type === 'CREATE_EVENT'">
      <label class="flex flex-wrap items-center gap-2 text-sm">
        Vorlage
        <select
          :value="modelValue.templateId ?? ''"
          :class="[selectClass, 'max-w-full']"
          @change="chooseTemplate(($event.target as HTMLSelectElement).value || null)"
        >
          <option value="">keine</option>
          <option
            v-for="template in (modelValue.type === 'CREATE_TASK' ? taskTemplates : eventTemplates)
              .data.value ?? []"
            :key="template.id"
            :value="template.id"
          >
            {{ templateOptionText(template) }}
          </option>
        </select>
      </label>
      <label
        v-if="modelValue.type === 'CREATE_TASK' && entityType === 'TASK'"
        class="flex items-center gap-2 text-sm"
      >
        <input
          type="checkbox"
          :checked="modelValue.asSubtaskOfTrigger"
          class="size-4"
          :disabled="stepsBlocked && !modelValue.asSubtaskOfTrigger"
          @change="patch({ asSubtaskOfTrigger: ($event.target as HTMLInputElement).checked })"
        />
        als Schritt der auslösenden Aufgabe
      </label>
      <p v-if="stepsBlocked" class="text-xs text-muted-foreground">
        Eine Vorlage mit Schritten kann nicht selbst ein Schritt werden.
      </p>
      <p v-if="modelValue.type === 'CREATE_EVENT'" class="text-xs text-muted-foreground">
        Legt keinen Termin an, sondern einen Vorschlag: er öffnet sich als normaler Termin-Dialog im
        Tab, in dem die Änderung gemacht wurde — oder wartet unter „Zu bestätigen".
      </p>
      <ActionFieldsEditor
        :model-value="modelValue.fields"
        :target="fieldTarget"
        @update:model-value="patch({ fields: $event })"
      />
    </template>

    <!-- Felder ändern -->
    <template v-else-if="modelValue.type === 'UPDATE_FIELDS'">
      <label class="flex flex-wrap items-center gap-2 text-sm">
        an
        <select
          :value="modelValue.target"
          :class="selectClass"
          @change="patch({ target: ($event.target as HTMLSelectElement).value, fields: {} })"
        >
          <option value="TRIGGER">
            {{ entityType === 'TASK' ? 'der auslösenden Aufgabe' : 'dem auslösenden Termin' }}
          </option>
          <option v-if="entityType === 'TASK'" value="PARENT_TASK">
            der übergeordneten Aufgabe
          </option>
        </select>
      </label>
      <ActionFieldsEditor
        :model-value="modelValue.fields"
        :target="fieldTarget"
        @update:model-value="patch({ fields: $event })"
      />
    </template>

    <!-- Kommentar -->
    <template v-else-if="modelValue.type === 'ADD_COMMENT'">
      <label class="flex flex-wrap items-center gap-2 text-sm">
        an
        <select
          :value="modelValue.target"
          :class="selectClass"
          @change="patch({ target: ($event.target as HTMLSelectElement).value })"
        >
          <option value="TRIGGER">
            {{ entityType === 'TASK' ? 'der auslösenden Aufgabe' : 'dem auslösenden Termin' }}
          </option>
          <option v-if="entityType === 'TASK'" value="PARENT_TASK">
            der übergeordneten Aufgabe
          </option>
        </select>
      </label>
      <textarea
        :value="modelValue.bodyMd"
        rows="2"
        class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        placeholder="Text des Kommentars"
        aria-label="Kommentar"
        @input="patch({ bodyMd: ($event.target as HTMLTextAreaElement).value })"
      />
    </template>

    <!-- Hinweis -->
    <template v-else-if="modelValue.type === 'NOTIFY'">
      <input
        type="text"
        :value="modelValue.message"
        class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
        placeholder="Text des Hinweises"
        aria-label="Hinweis"
        @input="patch({ message: ($event.target as HTMLInputElement).value })"
      />
      <p class="text-xs text-muted-foreground">
        Wird im Protokoll vermerkt und angezeigt, solange die Anwendung offen ist. Zustellung per
        Push und E-Mail folgt später.
      </p>
    </template>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
  </div>
</template>
