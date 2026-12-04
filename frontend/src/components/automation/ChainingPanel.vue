<script setup lang="ts">
import type { ActionConfig, AutomationEntityType, TriggerConfig } from '@planner/shared'
import { ACTION_LABELS, isValidDateExpression } from '@planner/shared'
import { Link2 } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '@/api/client'
import { useDeleteRule, useRules, useSaveRule, useTemplates } from '@/api/queries'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'

/**
 * „Danach": eine Verkettung an genau diesem Objekt.
 *
 * **Keine zweite Mechanik.** Es entsteht eine ganz normale Regel mit dem
 * Geltungsbereich „Objekt" — dieselbe Tabelle, dieselben Endpunkte,
 * dieselbe Ausführung wie im Regel-Builder. Hier nur verkürzt: Auslöser
 * vorbelegt, keine Bedingungen, wenige Aktionen. Wer mehr will, öffnet die
 * Regel im Builder; hat sie dort Bedingungen bekommen, sagt dieser Abschnitt
 * es, statt sie still zu übergehen.
 */
const props = defineProps<{
  entityType: AutomationEntityType
  entityId: string
  entityTitle: string
  /** Eine Instanz einer Serie: die Verkettung gilt nur für sie, nicht für die Serie. */
  seriesInstance?: boolean
}>()

const rules = useRules(() => ({ targetEntityId: props.entityId }))
const save = useSaveRule()
const remove = useDeleteRule()
const eventTemplates = useTemplates({ entityType: 'EVENT' })

type Kind = 'CREATE_TASK' | 'CREATE_EVENT' | 'ADD_COMMENT' | 'NOTIFY'
type When = 'COMPLETED' | 'DONE_EVENT' | 'NOT_DONE_EVENT'

const open = ref(false)
const when = ref<When>(props.entityType === 'TASK' ? 'COMPLETED' : 'DONE_EVENT')
const kind = ref<Kind>('CREATE_TASK')
const text = ref('')
const deadline = ref('')
const templateId = ref('')
const error = ref('')

const WHEN_LABELS: Record<When, string> = {
  COMPLETED: 'wenn erledigt',
  DONE_EVENT: 'wenn durchgeführt',
  NOT_DONE_EVENT: 'wenn nicht durchgeführt',
}
const whenOptions = computed<When[]>(() =>
  props.entityType === 'TASK' ? ['COMPLETED'] : ['DONE_EVENT', 'NOT_DONE_EVENT'],
)

function trigger(): TriggerConfig {
  if (when.value === 'COMPLETED') return { type: 'TASK_COMPLETED' }
  return {
    type: 'EVENT_STATUS_CHANGED',
    from: null,
    to: [when.value === 'DONE_EVENT' ? 'COMPLETED' : 'NOT_COMPLETED'],
  }
}

function action(): ActionConfig {
  switch (kind.value) {
    case 'CREATE_TASK':
      return {
        type: 'CREATE_TASK',
        templateId: null,
        asSubtaskOfTrigger: false,
        fields: {
          title: { kind: 'LITERAL', value: text.value.trim() },
          ...(deadline.value.trim()
            ? { latestEndAt: { kind: 'EXPRESSION', expression: deadline.value.trim() } }
            : {}),
        },
      }
    case 'CREATE_EVENT':
      return {
        type: 'CREATE_EVENT',
        templateId: templateId.value || null,
        fields: text.value.trim() ? { title: { kind: 'LITERAL', value: text.value.trim() } } : {},
      }
    case 'ADD_COMMENT':
      return { type: 'ADD_COMMENT', target: 'TRIGGER', bodyMd: text.value.trim() }
    case 'NOTIFY':
      return { type: 'NOTIFY', message: text.value.trim() }
  }
}

/** Ohne Text gibt es keine Aufgabe, keinen Kommentar, keinen Hinweis — erst gar nicht absenden. */
const textMissing = computed(() => kind.value !== 'CREATE_EVENT' && text.value.trim() === '')

const deadlineInvalid = computed(
  () =>
    kind.value === 'CREATE_TASK' &&
    deadline.value.trim() !== '' &&
    !isValidDateExpression(deadline.value.trim()),
)

async function create(): Promise<void> {
  error.value = ''
  const config = action()
  try {
    await save.mutateAsync({
      body: {
        name: `${WHEN_LABELS[when.value]}: ${ACTION_LABELS[config.type]}`.replace(/^./, (c) =>
          c.toUpperCase(),
        ),
        scope: 'OBJECT',
        entityType: props.entityType,
        targetEntityId: props.entityId,
        triggerConfig: trigger(),
        conditionTree: null,
        actions: [{ config }],
      },
    })
    open.value = false
    text.value = ''
    deadline.value = ''
    templateId.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

async function deleteRule(id: string): Promise<void> {
  error.value = ''
  try {
    await remove.mutateAsync(id)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm'
</script>

<template>
  <section class="space-y-2" data-testid="chaining-panel">
    <div class="flex items-center justify-between gap-2">
      <h3 class="flex items-center gap-1.5 text-sm font-medium">
        <Link2 class="size-4 text-muted-foreground" aria-hidden="true" />
        Danach
      </h3>
      <button
        v-if="!open"
        type="button"
        class="text-sm text-muted-foreground hover:text-foreground"
        @click="open = true"
      >
        Verkettung hinzufügen
      </button>
    </div>

    <p v-if="entityType === 'TASK'" class="text-xs text-muted-foreground">
      Eine Wiederholung („X nach Erledigung") gehört zur Aufgabe selbst und steht oben bei den
      zeitlichen Randbedingungen. Eine Verkettung hier ist eine Regel an genau dieser Aufgabe.
    </p>

    <p v-else-if="seriesInstance" class="text-xs text-muted-foreground">
      Gilt nur für diesen einen Termin, nicht für die ganze Serie — und entfällt, wenn die Serie ab
      hier oder als Ganzes neu gefasst wird.
    </p>

    <Alert v-if="error" variant="destructive">{{ error }}</Alert>

    <ul v-if="(rules.data.value ?? []).length" class="space-y-1 text-sm">
      <li
        v-for="rule in rules.data.value ?? []"
        :key="rule.id"
        class="flex flex-wrap items-baseline gap-x-2"
        data-testid="chaining-rule"
      >
        <span :class="rule.enabled ? '' : 'text-muted-foreground line-through'">{{
          rule.summary
        }}</span>
        <span v-if="rule.conditionTree" class="text-xs text-amber-700 dark:text-amber-300">
          hat Bedingungen — im Regel-Editor bearbeiten
        </span>
        <RouterLink
          :to="{ name: 'automatisierung-regel', params: { id: rule.id } }"
          class="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          bearbeiten
        </RouterLink>
        <button
          type="button"
          class="text-xs text-muted-foreground hover:text-destructive"
          @click="deleteRule(rule.id)"
        >
          entfernen
        </button>
      </li>
    </ul>
    <p v-else-if="!open" class="text-sm text-muted-foreground">Keine Verkettung.</p>

    <form v-if="open" class="space-y-2 rounded-md border p-3" @submit.prevent="create">
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <select v-model="when" :class="selectClass" aria-label="Wann">
          <option v-for="option in whenOptions" :key="option" :value="option">
            {{ WHEN_LABELS[option] }}
          </option>
        </select>
        <select v-model="kind" :class="selectClass" aria-label="Was dann">
          <option value="CREATE_TASK">{{ ACTION_LABELS.CREATE_TASK }}</option>
          <option value="CREATE_EVENT">{{ ACTION_LABELS.CREATE_EVENT }}</option>
          <option value="ADD_COMMENT">{{ ACTION_LABELS.ADD_COMMENT }}</option>
          <option value="NOTIFY">{{ ACTION_LABELS.NOTIFY }}</option>
        </select>
      </div>

      <template v-if="kind === 'CREATE_TASK'">
        <Input v-model="text" placeholder="Titel der neuen Aufgabe" aria-label="Titel" />
        <Input
          v-model="deadline"
          placeholder="Frist, z.B. today + 6w (optional)"
          aria-label="Frist"
          :invalid="deadlineInvalid"
          class="font-mono"
        />
      </template>
      <template v-else-if="kind === 'CREATE_EVENT'">
        <select v-model="templateId" :class="[selectClass, 'w-full']" aria-label="Vorlage">
          <option value="">ohne Vorlage</option>
          <option
            v-for="template in eventTemplates.data.value ?? []"
            :key="template.id"
            :value="template.id"
          >
            {{ template.name }}
          </option>
        </select>
        <Input v-model="text" placeholder="Titel (optional)" aria-label="Titel" />
      </template>
      <Input
        v-else
        v-model="text"
        :placeholder="kind === 'NOTIFY' ? 'Text des Hinweises' : 'Text des Kommentars'"
        aria-label="Text"
      />

      <div class="flex flex-wrap items-center justify-end gap-2">
        <RouterLink
          :to="{
            name: 'automatisierung-regel-neu',
            query: { ziel: entityId, art: entityType, titel: entityTitle },
          }"
          class="mr-auto text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Mit Bedingungen im Regel-Editor
        </RouterLink>
        <Button type="button" size="sm" variant="ghost" @click="open = false">Abbrechen</Button>
        <Button
          type="submit"
          size="sm"
          :loading="save.isPending.value"
          :disabled="deadlineInvalid || textMissing"
        >
          Verkettung anlegen
        </Button>
      </div>
    </form>
  </section>
</template>
