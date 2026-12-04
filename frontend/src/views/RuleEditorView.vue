<script setup lang="ts">
import type {
  ActionConfig,
  AutomationEntityType,
  AutomationRuleDto,
  ConditionNode,
  RulePreviewRequest,
  RuleScope,
  TriggerConfig,
} from '@planner/shared'
import { describeRule } from '@planner/shared'
import { ArrowLeft, Plus } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ApiError } from '@/api/client'
import { useRule, useSaveRule } from '@/api/queries'
import ActionEditor from '@/components/automation/ActionEditor.vue'
import ConditionNodeEditor from '@/components/automation/ConditionNodeEditor.vue'
import RulePreview from '@/components/automation/RulePreview.vue'
import TriggerEditor from '@/components/automation/TriggerEditor.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { FIELD_LABELS } from '@/composables/useFormat'
import { addChild, newGroup, newLeaf, wrapInGroup } from '@/composables/useConditionTree'

/**
 * Der Regel-Builder: Wann (Auslöser), Wenn (Bedingungen), Dann (Aktionen).
 *
 * Die Beschriftungen kommen aus `/shared` — die Oberfläche erfindet keine
 * eigenen Texte, sonst hiesse derselbe Auslöser in der Liste anders als hier.
 * Geprüft wird beim Speichern auf dem Server; die Grenzen des Baums sperrt
 * schon der Editor.
 */
interface ActionDraft {
  key: number
  id?: string
  config: ActionConfig
}

interface Draft {
  name: string
  enabled: boolean
  scope: RuleScope
  targetEntityId: string | null
  targetTitle: string | null
  /** Die Art des Ziels — beim Zurückwechseln auf „Ein Objekt" muss sie wieder stimmen. */
  targetType: AutomationEntityType
  entityType: AutomationEntityType
  triggerConfig: TriggerConfig
  conditionTree: ConditionNode | null
  reactToAutomation: boolean
  actions: ActionDraft[]
}

const route = useRoute()
const router = useRouter()
const save = useSaveRule()

const ruleId = computed(() =>
  typeof route.params.id === 'string' && route.params.id !== '' ? route.params.id : null,
)
const existing = useRule(ruleId)

let keys = 0
const draft = ref<Draft | null>(null)
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

function freshDraft(): Draft {
  // Verkettung am Objekt: der Dialog einer Aufgabe oder eines Termins öffnet
  // den Builder mit dem Objekt als Ziel.
  const target = typeof route.query.ziel === 'string' ? route.query.ziel : null
  const art = route.query.art === 'EVENT' ? 'EVENT' : 'TASK'
  return {
    name: '',
    enabled: true,
    scope: target ? 'OBJECT' : 'GLOBAL',
    targetEntityId: target,
    targetTitle: typeof route.query.titel === 'string' ? route.query.titel : null,
    targetType: art,
    entityType: target ? art : 'TASK',
    triggerConfig:
      art === 'EVENT' && target
        ? { type: 'EVENT_STATUS_CHANGED', from: null, to: ['COMPLETED'] }
        : { type: 'TASK_COMPLETED' },
    conditionTree: null,
    reactToAutomation: false,
    actions: [{ key: ++keys, config: { type: 'NOTIFY', message: '' } }],
  }
}

function fromRule(rule: AutomationRuleDto): Draft {
  return {
    name: rule.name,
    enabled: rule.enabled,
    scope: rule.scope,
    targetEntityId: rule.targetEntityId,
    targetTitle: rule.targetEntityTitle,
    targetType: rule.entityType,
    entityType: rule.entityType,
    triggerConfig: rule.triggerConfig,
    conditionTree: rule.conditionTree,
    reactToAutomation: rule.reactToAutomation,
    actions: rule.actions.map((action) => ({ key: ++keys, id: action.id, config: action.config })),
  }
}

// Einmal laden, danach gehört der Entwurf der Bearbeitung — eine
// Hintergrundaktualisierung darf ihn nicht überschreiben.
let loadedId: string | null = null
watch(
  [ruleId, () => existing.data.value],
  ([id, rule]) => {
    if (!id) {
      if (!draft.value) draft.value = freshDraft()
      return
    }
    if (rule && (!draft.value || loadedId !== rule.id)) {
      draft.value = fromRule(rule)
      loadedId = rule.id
    }
  },
  { immediate: true },
)

/** Objektart wechseln: Auslöser, Baum und Aktionen passen nicht mehr. */
function setEntityType(entityType: AutomationEntityType): void {
  if (!draft.value) return
  draft.value = {
    ...draft.value,
    entityType,
    triggerConfig: entityType === 'TASK' ? { type: 'TASK_COMPLETED' } : { type: 'ENTITY_CREATED' },
    conditionTree: null,
    actions: [{ key: ++keys, config: { type: 'NOTIFY', message: '' } }],
  }
}

/**
 * Geltungsbereich wechseln. „Ein Objekt" gibt es nur mit einem Ziel — das
 * bringt die Verkettung aus dem Dialog der Aufgabe oder des Termins mit. Wer
 * dazwischen auf „Alle" und eine andere Objektart gewechselt hat, bekommt
 * beim Zurückwechseln die Art des Ziels zurück: eine Termin-Regel an einer
 * Aufgabe wiese der Server ab.
 */
function setScope(scope: RuleScope): void {
  const current = draft.value
  if (!current) return
  if (scope === 'OBJECT') {
    if (!current.targetEntityId) return
    if (current.entityType !== current.targetType) setEntityType(current.targetType)
  }
  draft.value!.scope = scope
}

function addCondition(): void {
  if (!draft.value) return
  const tree = draft.value.conditionTree
  draft.value.conditionTree = tree
    ? addChild(wrapInGroup(tree), [], newLeaf(draft.value.entityType))
    : newGroup(draft.value.entityType)
}

function moveAction(index: number, delta: -1 | 1): void {
  const list = draft.value?.actions
  if (!list) return
  const target = index + delta
  if (target < 0 || target >= list.length) return
  const [item] = list.splice(index, 1)
  list.splice(target, 0, item!)
}

function addAction(): void {
  draft.value?.actions.push({ key: ++keys, config: { type: 'NOTIFY', message: '' } })
}

const summary = computed(() =>
  draft.value
    ? describeRule({
        triggerConfig: draft.value.triggerConfig,
        conditionTree: draft.value.conditionTree,
        actions: draft.value.actions,
      })
    : '',
)

/**
 * Warnung, kein Verbot: eine Regel, die auf eine Feldänderung reagiert und
 * dasselbe Feld selbst ändert, ist fast immer ein Versehen — aber nicht immer.
 */
const selfTrigger = computed(() => {
  const current = draft.value
  if (!current || current.triggerConfig.type !== 'FIELD_CHANGED') return []
  const watched = new Set(current.triggerConfig.fields)
  return current.actions.flatMap((action) =>
    action.config.type === 'UPDATE_FIELDS' && action.config.target === 'TRIGGER'
      ? Object.keys(action.config.fields).filter((field) => watched.has(field))
      : [],
  )
})

const previewRequest = computed<RulePreviewRequest | null>(() => {
  const current = draft.value
  if (!current) return null
  if (current.scope === 'OBJECT' && !current.targetEntityId) return null
  return {
    entityType: current.entityType,
    triggerType: current.triggerConfig.type,
    scope: current.scope,
    ...(current.scope === 'OBJECT' ? { targetEntityId: current.targetEntityId } : {}),
    conditionTree: current.conditionTree,
  }
})

function actionError(index: number): string | undefined {
  const prefix = `actions.${index}`
  const entry = Object.entries(fieldErrors.value).find(([path]) => path.startsWith(prefix))
  return entry?.[1]
}

async function submit(): Promise<void> {
  const current = draft.value
  if (!current) return
  error.value = ''
  fieldErrors.value = {}
  const common = {
    name: current.name.trim(),
    enabled: current.enabled,
    triggerConfig: current.triggerConfig,
    conditionTree: current.conditionTree,
    reactToAutomation: current.reactToAutomation,
    actions: current.actions.map((action) => ({
      ...(action.id ? { id: action.id } : {}),
      config: action.config,
    })),
  }
  const body = ruleId.value
    ? common
    : {
        ...common,
        scope: current.scope,
        entityType: current.entityType,
        ...(current.scope === 'OBJECT' ? { targetEntityId: current.targetEntityId } : {}),
      }
  try {
    await save.mutateAsync({ ...(ruleId.value ? { id: ruleId.value } : {}), body })
    await router.push({ name: 'automatisierung-regeln' })
  } catch (caught) {
    if (caught instanceof ApiError) {
      fieldErrors.value = caught.fieldErrors
      error.value = caught.message
    } else {
      error.value = 'Die Regel konnte nicht gespeichert werden.'
    }
  }
}

const selectClass = 'h-10 rounded-md border border-input bg-background px-3 text-sm'
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:py-10">
    <RouterLink
      :to="{ name: 'automatisierung-regeln' }"
      class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft class="size-4" aria-hidden="true" /> Alle Regeln
    </RouterLink>

    <p v-if="ruleId && existing.isError.value" class="text-sm text-destructive">
      Diese Regel gibt es nicht.
    </p>

    <form v-if="draft" class="space-y-6" novalidate @submit.prevent="submit">
      <div class="space-y-1">
        <h1 class="text-2xl font-semibold tracking-tight">
          {{ ruleId ? 'Regel bearbeiten' : 'Neue Regel' }}
        </h1>
        <p class="text-sm text-muted-foreground" data-testid="rule-summary">{{ summary }}</p>
      </div>

      <Alert v-if="error" variant="destructive">{{ error }}</Alert>

      <!-- Name und Geltungsbereich -->
      <section class="space-y-3">
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1.5 text-sm">
            <span class="font-medium">Name</span>
            <Input v-model="draft.name" placeholder="z.B. Termin nach dem Coiffeur" />
            <span v-if="fieldErrors.name" class="text-destructive">{{ fieldErrors.name }}</span>
          </label>
          <label class="space-y-1.5 text-sm">
            <span class="font-medium">Gilt für</span>
            <select
              :value="draft.entityType"
              :class="[selectClass, 'w-full']"
              :disabled="Boolean(ruleId) || draft.scope === 'OBJECT'"
              @change="
                setEntityType(($event.target as HTMLSelectElement).value as AutomationEntityType)
              "
            >
              <option value="TASK">Aufgaben</option>
              <option value="EVENT">Termine</option>
            </select>
          </label>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="font-medium">Wo</span>
          <select
            :value="draft.scope"
            :class="selectClass"
            :disabled="Boolean(ruleId)"
            aria-label="Geltungsbereich"
            data-testid="rule-scope"
            @change="setScope(($event.target as HTMLSelectElement).value as RuleScope)"
          >
            <option value="GLOBAL">Alle</option>
            <option value="OBJECT" :disabled="!draft.targetEntityId">Ein Objekt</option>
          </select>
          <span v-if="draft.scope === 'OBJECT'" class="text-muted-foreground">
            Verkettung: gilt nur für „{{ draft.targetTitle ?? 'dieses Objekt' }}".
          </span>
          <span v-else-if="!draft.targetEntityId" class="text-muted-foreground">
            Regeln für ein einzelnes Objekt entstehen im Dialog der Aufgabe oder des Termins.
          </span>
          <span v-if="fieldErrors.targetEntityId" class="w-full text-destructive">
            {{ fieldErrors.targetEntityId }}
          </span>
        </div>
      </section>

      <!-- Wann -->
      <section class="space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Wann</h2>
        <TriggerEditor v-model="draft.triggerConfig" :entity-type="draft.entityType" />
        <p v-if="fieldErrors.triggerConfig" class="text-sm text-destructive">
          {{ fieldErrors.triggerConfig }}
        </p>
      </section>

      <!-- Wenn -->
      <section class="space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Wenn</h2>
        <p v-if="!draft.conditionTree" class="text-sm text-muted-foreground">
          Ohne Bedingung — die Regel gilt bei jedem Auslösen.
        </p>
        <ConditionNodeEditor
          v-if="draft.conditionTree"
          :tree="draft.conditionTree"
          :path="[]"
          :entity-type="draft.entityType"
          @update:tree="draft.conditionTree = $event"
        />
        <button
          v-if="!draft.conditionTree || draft.conditionTree.kind === 'LEAF'"
          type="button"
          class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          @click="addCondition"
        >
          <Plus class="size-4" aria-hidden="true" /> Bedingung
        </button>
        <p v-if="fieldErrors.conditionTree" class="text-sm text-destructive">
          {{ fieldErrors.conditionTree }}
        </p>
        <RulePreview :request="previewRequest" />
      </section>

      <!-- Dann -->
      <section class="space-y-2">
        <h2 class="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Dann</h2>
        <ActionEditor
          v-for="(action, index) in draft.actions"
          :key="action.key"
          v-model="action.config"
          :entity-type="draft.entityType"
          :trigger="draft.triggerConfig.type"
          :index="index"
          :count="draft.actions.length"
          :error="actionError(index)"
          @remove="draft.actions.splice(index, 1)"
          @move="moveAction(index, $event)"
        />
        <button
          v-if="draft.actions.length < 20"
          type="button"
          class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          @click="addAction"
        >
          <Plus class="size-4" aria-hidden="true" /> Aktion
        </button>
        <p v-if="selfTrigger.length" class="text-sm text-amber-700 dark:text-amber-300">
          Die Regel reagiert auf Änderungen an
          {{ selfTrigger.map((field) => FIELD_LABELS[field] ?? field).join(', ') }} und ändert
          dasselbe Feld selbst. Das ist erlaubt, aber meist ein Versehen.
        </p>
      </section>

      <!-- Verhalten -->
      <section class="space-y-2 text-sm">
        <label class="flex items-center gap-2">
          <input v-model="draft.enabled" type="checkbox" class="size-4" />
          eingeschaltet
        </label>
        <label class="flex items-start gap-2">
          <input v-model="draft.reactToAutomation" type="checkbox" class="mt-0.5 size-4" />
          <span>
            auch auf Änderungen anderer Regeln reagieren
            <span v-if="draft.reactToAutomation" class="block text-amber-700 dark:text-amber-300">
              Achtung: so können zwei Regeln einander auslösen. Ketten stoppen nach drei Regeln,
              Kreise sofort — aber jede gestoppte Kette steht dann als Blockade im Protokoll.
            </span>
          </span>
        </label>
      </section>

      <div class="flex justify-end gap-2">
        <RouterLink :to="{ name: 'automatisierung-regeln' }">
          <Button type="button" variant="ghost">Abbrechen</Button>
        </RouterLink>
        <Button type="submit" :loading="save.isPending.value">Speichern</Button>
      </div>
    </form>
  </div>
</template>
