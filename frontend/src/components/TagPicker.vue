<script setup lang="ts">
import { ref } from 'vue'
import { ApiError } from '@/api/client'
import { useCreateTag, useTags } from '@/api/queries'
import Input from '@/components/ui/Input.vue'

/**
 * Tags auswählen — und bei Bedarf gleich anlegen.
 *
 * Tags sind die Ordnung des Mandanten — sie filtern, gruppieren und färben —
 * und entstehen trotzdem fast immer im Moment des Erfassens („das ist auch
 * ein Telefonat"). Ein Umweg über eine Verwaltung würde den Gedanken
 * unterbrechen, deshalb legt das Feld hier direkt an.
 *
 * Beim Anlegen wird bewusst keine Farbe abgefragt: der Server vergibt eine
 * Vorgabe, und wer eine eigene will, ändert sie in den Einstellungen. Ein
 * Farbwähler an dieser Stelle machte aus einem Wort Tippen ein Formular.
 *
 * Der erste gewählte Tag (nach Name) bestimmt die Farbe des Objekts; die
 * Punkte an den nicht gewählten Tags zeigen deshalb schon vorher, welche
 * Farbe man sich mit einem Klick einhandelt.
 */
const selected = defineModel<string[]>({ required: true })
/**
 * Ohne Anlegen: Im Entwurfsmodus des Diktats (Details-Dialog einer Karte)
 * darf nichts gespeichert werden, auch kein Tag (`docs/spec-diktat.md`, 5.7).
 */
const props = withDefaults(defineProps<{ allowCreate?: boolean }>(), { allowCreate: true })

const tags = useTags()
const createTag = useCreateTag()

const newName = ref('')
const adding = ref(false)
const error = ref('')

function toggle(tagId: string): void {
  const index = selected.value.indexOf(tagId)
  if (index === -1) selected.value = [...selected.value, tagId]
  else selected.value = selected.value.filter((id) => id !== tagId)
}

async function create(): Promise<void> {
  const name = newName.value.trim()
  if (!name) return
  error.value = ''
  try {
    const tag = await createTag.mutateAsync({ name })
    // Neu angelegt heisst gewollt: direkt zuweisen.
    selected.value = [...selected.value, tag.id]
    newName.value = ''
    adding.value = false
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Der Tag konnte nicht entstehen.'
  }
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        v-for="tag in tags.data.value ?? []"
        :key="tag.id"
        type="button"
        class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors"
        :class="
          selected.includes(tag.id)
            ? 'border-transparent text-background'
            : 'text-muted-foreground hover:bg-accent'
        "
        :style="selected.includes(tag.id) ? { backgroundColor: tag.color, color: '#fff' } : {}"
        :aria-pressed="selected.includes(tag.id)"
        @click="toggle(tag.id)"
      >
        <span
          v-if="!selected.includes(tag.id)"
          class="size-2 shrink-0 rounded-full"
          :style="{ backgroundColor: tag.color }"
          aria-hidden="true"
        />
        {{ tag.name }}
      </button>

      <button
        v-if="props.allowCreate && !adding"
        type="button"
        class="rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent"
        @click="adding = true"
      >
        + Neuer Tag
      </button>
    </div>

    <form v-if="props.allowCreate && adding" class="flex gap-2" @submit.prevent="create">
      <Input
        v-model="newName"
        placeholder="Name des Tags"
        class="h-8 max-w-52 text-sm"
        autofocus
        @keydown.esc="adding = false"
      />
      <button
        type="submit"
        class="text-xs text-primary underline-offset-4 hover:underline"
        :disabled="createTag.isPending.value"
      >
        Anlegen
      </button>
      <button
        type="button"
        class="text-xs text-muted-foreground underline-offset-4 hover:underline"
        @click="adding = false"
      >
        Abbrechen
      </button>
    </form>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
    <p
      v-else-if="!(tags.data.value ?? []).length && !(props.allowCreate && adding)"
      class="text-sm text-muted-foreground"
    >
      Noch keine Tags angelegt.
    </p>
  </div>
</template>
