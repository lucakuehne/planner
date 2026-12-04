<script setup lang="ts">
import { LayoutTemplate } from 'lucide-vue-next'
import { ref } from 'vue'
import { ApiError } from '@/api/client'
import { useTemplateFromEntity } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'

/**
 * „Als Vorlage speichern" für ein bestehendes Objekt.
 *
 * Nimmt den **gespeicherten** Stand, nicht das, was gerade im Formular
 * steht: der Server liest das Objekt selbst. Übernommen wird nur, was eine
 * Vorlage tragen darf — ohne feste Zeiten, aus Beginn und Ende wird die Länge.
 */
const props = defineProps<{
  entityType: 'TASK' | 'EVENT'
  entityId: string
  suggestedName: string
}>()

const fromEntity = useTemplateFromEntity()
const open = ref(false)
const name = ref('')
const message = ref('')
const failed = ref(false)

function start(): void {
  name.value = props.suggestedName
  message.value = ''
  failed.value = false
  open.value = true
}

async function save(): Promise<void> {
  message.value = ''
  failed.value = false
  try {
    const template = await fromEntity.mutateAsync({
      entityType: props.entityType,
      entityId: props.entityId,
      name: name.value.trim(),
    })
    open.value = false
    message.value = `Vorlage „${template.name}" gespeichert.`
  } catch (error) {
    failed.value = true
    message.value = error instanceof ApiError ? error.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center justify-end gap-2">
    <form v-if="open" class="flex flex-wrap items-center gap-2" @submit.prevent="save">
      <Input
        v-model="name"
        class="h-8 w-44 text-sm"
        aria-label="Name der Vorlage"
        placeholder="Name der Vorlage"
        autofocus
      />
      <Button type="submit" size="sm" :loading="fromEntity.isPending.value">Speichern</Button>
      <Button type="button" size="sm" variant="ghost" @click="open = false">Abbrechen</Button>
    </form>
    <button
      v-else
      type="button"
      class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      @click="start"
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
