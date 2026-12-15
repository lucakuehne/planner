<script setup lang="ts">
import type {
  AutomationEntityType,
  ConditionGroup,
  ConditionLeaf,
  ConditionNode,
  ConditionOperator,
} from '@planner/shared'
import {
  conditionFieldsFor,
  fieldLabel,
  findConditionField,
  OPERATOR_LABELS,
  operatorsFor,
} from '@planner/shared'
import { Plus, X } from 'lucide-vue-next'
import { computed } from 'vue'
import ConditionValueInput from '@/components/automation/ConditionValueInput.vue'
import { offeredFields } from '@/lib/features'
import {
  addChild,
  canAdd,
  changeLeaf,
  newGroup,
  newLeaf,
  nodeAt,
  removeAt,
  replaceAt,
  type Path,
} from '@/composables/useConditionTree'

/**
 * Ein Knoten des Bedingungsbaums — Gruppe oder Bedingung, rekursiv.
 *
 * Jede Änderung liefert einen **neuen ganzen Baum** nach oben; der Knoten
 * kennt nur seinen Pfad. So bleibt der Baum an einer Stelle, und die
 * Grenzen (Tiefe, Knotenzahl) werden am ganzen Baum geprüft, nicht an einem
 * Ausschnitt.
 */
const props = defineProps<{
  tree: ConditionNode
  path: Path
  entityType: AutomationEntityType
}>()
const emit = defineEmits<{ 'update:tree': [ConditionNode | null] }>()

const node = computed(() => nodeAt(props.tree, props.path))
const group = computed(() => (node.value.kind === 'GROUP' ? (node.value as ConditionGroup) : null))
const leaf = computed(() => (node.value.kind === 'LEAF' ? (node.value as ConditionLeaf) : null))
// Ohne sichtbare Tags kein «Tags» zur Auswahl — ausser die Bedingung nutzt es schon.
const fields = computed(() =>
  offeredFields(
    conditionFieldsFor(props.entityType),
    (field) => field.key,
    leaf.value ? [leaf.value.field] : [],
  ),
)
const operators = computed(() => {
  const field = leaf.value ? findConditionField(props.entityType, leaf.value.field) : null
  return field ? operatorsFor(field.type) : []
})
const isRoot = computed(() => props.path.length === 0)
/** Ein Feld, das es nicht mehr gibt (frühere Priorität): sichtbar statt einer leeren Auswahl. */
const retiredField = computed(() =>
  leaf.value && !fields.value.some((field) => field.key === leaf.value!.field)
    ? leaf.value.field
    : null,
)

function update(next: ConditionNode): void {
  emit('update:tree', replaceAt(props.tree, props.path, next))
}

function patchLeaf(patch: { field?: string; operator?: ConditionOperator; value?: unknown }): void {
  if (!leaf.value) return
  update(changeLeaf(props.entityType, leaf.value, patch as Parameters<typeof changeLeaf>[2]))
}

function add(kind: 'LEAF' | 'GROUP'): void {
  const child = kind === 'LEAF' ? newLeaf(props.entityType) : newGroup(props.entityType)
  emit('update:tree', addChild(props.tree, props.path, child))
}

function remove(): void {
  emit('update:tree', removeAt(props.tree, props.path))
}
</script>

<template>
  <!-- Gruppe -->
  <div
    v-if="group"
    class="space-y-2 rounded-md border p-2"
    :class="group.negate ? 'border-amber-500/50 bg-amber-500/5' : 'bg-muted/20'"
    data-testid="condition-group"
  >
    <div class="flex flex-wrap items-center gap-2 text-xs">
      <label class="flex items-center gap-1">
        <input
          type="checkbox"
          :checked="group.negate"
          class="size-3.5"
          @change="update({ ...group, negate: ($event.target as HTMLInputElement).checked })"
        />
        nicht
      </label>
      <div
        class="inline-flex overflow-hidden rounded-md border"
        role="group"
        aria-label="Verknüpfung"
      >
        <button
          v-for="combinator in ['AND', 'OR'] as const"
          :key="combinator"
          type="button"
          class="px-2 py-0.5"
          :class="
            group.combinator === combinator ? 'bg-foreground text-background' : 'hover:bg-accent'
          "
          :aria-pressed="group.combinator === combinator"
          @click="update({ ...group, combinator })"
        >
          {{ combinator === 'AND' ? 'alle' : 'mindestens eine' }}
        </button>
      </div>
      <span class="text-muted-foreground">
        {{
          group.combinator === 'AND'
            ? 'dieser Bedingungen müssen zutreffen'
            : 'dieser Bedingungen muss zutreffen'
        }}
      </span>
      <button
        v-if="!isRoot"
        type="button"
        class="ml-auto text-muted-foreground hover:text-destructive"
        aria-label="Gruppe entfernen"
        @click="remove"
      >
        <X class="size-4" aria-hidden="true" />
      </button>
    </div>

    <div class="space-y-2 pl-3">
      <ConditionNodeEditor
        v-for="(_, index) in group.children"
        :key="index"
        :tree="tree"
        :path="[...path, index]"
        :entity-type="entityType"
        @update:tree="emit('update:tree', $event)"
      />
    </div>

    <div class="flex flex-wrap gap-2 pl-3">
      <button
        type="button"
        class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
        :disabled="!canAdd(tree, path, 'LEAF')"
        :title="canAdd(tree, path, 'LEAF') ? '' : 'Höchstens 4 Ebenen und 32 Bedingungen'"
        @click="add('LEAF')"
      >
        <Plus class="size-3.5" aria-hidden="true" /> Bedingung
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
        :disabled="!canAdd(tree, path, 'GROUP')"
        :title="canAdd(tree, path, 'GROUP') ? '' : 'Höchstens 4 Ebenen und 32 Bedingungen'"
        @click="add('GROUP')"
      >
        <Plus class="size-3.5" aria-hidden="true" /> Gruppe
      </button>
    </div>
  </div>

  <!-- Bedingung -->
  <div v-else-if="leaf" class="flex flex-wrap items-center gap-2" data-testid="condition-leaf">
    <select
      :value="leaf.field"
      class="h-9 rounded-md border border-input bg-background px-2 text-sm"
      aria-label="Feld"
      @change="patchLeaf({ field: ($event.target as HTMLSelectElement).value })"
    >
      <option v-if="retiredField" :value="retiredField" disabled>
        {{ fieldLabel(retiredField, entityType) }}
      </option>
      <option v-for="field in fields" :key="field.key" :value="field.key">{{ field.label }}</option>
    </select>
    <select
      :value="leaf.operator"
      class="h-9 rounded-md border border-input bg-background px-2 text-sm"
      aria-label="Vergleich"
      @change="
        patchLeaf({ operator: ($event.target as HTMLSelectElement).value as ConditionOperator })
      "
    >
      <option v-for="operator in operators" :key="operator" :value="operator">
        {{ OPERATOR_LABELS[operator] }}
      </option>
    </select>
    <ConditionValueInput
      :entity-type="entityType"
      :leaf="leaf"
      @update:value="patchLeaf({ value: $event })"
    />
    <button
      type="button"
      class="text-muted-foreground hover:text-destructive"
      aria-label="Bedingung entfernen"
      @click="remove"
    >
      <X class="size-4" aria-hidden="true" />
    </button>
  </div>
</template>
