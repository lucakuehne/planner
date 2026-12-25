<script setup lang="ts">
import type { DictationTaskDraft, DictationTemplateChoice, ShopDto } from '@planner/shared'
import { computed, ref, useId } from 'vue'
import { useTemplates } from '@/api/queries'
import TemplateStepList from '@/components/template/TemplateStepList.vue'
import Button from '@/components/ui/Button.vue'
import { stepCount } from '@/lib/steps'
import { templateExtrasText } from '@/lib/template-steps'

/**
 * «Vorlage «Wäsche waschen» verwenden (3 Schritte)» auf einer Aufgabenkarte ohne
 * eigene Schritte. «Schritte ansehen» zeigt, was dann entsteht; ist die Vorlage
 * nicht geladen (kein Empfang), fehlt nur dieser Knopf.
 */
const props = defineProps<{
  choice: DictationTemplateChoice
  draft: DictationTaskDraft
  shops: ShopDto[]
}>()
const emit = defineEmits<{ use: [boolean] }>()

const listId = useId()
const open = ref(false)
const templates = useTemplates({ entityType: 'TASK' })
const template = computed(
  () => templates.data.value?.find(({ id }) => id === props.choice.id) ?? null,
)
const extras = computed(
  () =>
    template.value &&
    templateExtrasText(
      template.value,
      props.draft,
      new Map(props.shops.map((shop) => [shop.id, shop.name])),
    ),
)
</script>

<template>
  <div class="space-y-2" data-testid="dictation-template">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label class="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          class="size-5 shrink-0"
          :checked="choice.use"
          @change="emit('use', ($event.target as HTMLInputElement).checked)"
        />
        <span class="min-w-0 break-words">
          Vorlage «{{ choice.name }}» verwenden ({{ stepCount(choice.stepCount) }})
        </span>
      </label>
      <Button
        v-if="template"
        type="button"
        variant="ghost"
        size="sm"
        class="h-11"
        :aria-expanded="open"
        :aria-controls="open ? listId : undefined"
        @click="open = !open"
      >
        {{ open ? 'Schritte ausblenden' : 'Schritte ansehen' }}
      </Button>
    </div>
    <TemplateStepList
      v-if="template && open"
      :id="listId"
      :template="template"
      :heading="`Schritte aus «${template.name}»`"
    >
      <p v-if="extras" class="break-words text-xs text-muted-foreground">{{ extras }}</p>
    </TemplateStepList>
  </div>
</template>
