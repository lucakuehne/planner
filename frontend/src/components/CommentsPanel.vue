<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { computed, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useActivity,
  useComments,
  useCreateComment,
  useDeleteComment,
  useUpdateComment,
  type CommentTarget,
} from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import {
  ACTIVITY_ACTION_LABELS,
  FIELD_LABELS,
  formatChangeValue,
  formatRelative,
} from '@/composables/useFormat'
import { withoutTagChanges } from '@/lib/features'

/**
 * Kommentare und Verlauf zu einer Aufgabe oder einem Termin.
 *
 * Beides in einem Block mit zwei Reitern statt untereinander: der Verlauf
 * wird selten gelesen, würde aber als zweite Liste jedes Mal den Kommentar
 * nach unten schieben.
 */
const props = defineProps<{ entityType: CommentTarget; entityId: string }>()

const comments = useComments(
  () => props.entityType,
  () => props.entityId,
)
const activity = useActivity(
  () => props.entityType,
  () => props.entityId,
)
// Ohne sichtbare Tags auch keine Tag-Änderungen im Verlauf (`lib/features.ts`).
const activityEntries = computed(() => withoutTagChanges(activity.data.value ?? []))
const createComment = useCreateComment()
const updateComment = useUpdateComment()
const deleteComment = useDeleteComment()

const tab = ref<'kommentare' | 'verlauf'>('kommentare')
const draft = ref('')
const editingId = ref<string | null>(null)
const editingBody = ref('')
const error = ref('')

async function submit(): Promise<void> {
  const bodyMd = draft.value.trim()
  if (!bodyMd) return
  error.value = ''
  try {
    await createComment.mutateAsync({
      entityType: props.entityType,
      entityId: props.entityId,
      bodyMd,
    })
    draft.value = ''
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Der Kommentar blieb ungesendet.'
  }
}

function startEdit(id: string, bodyMd: string): void {
  editingId.value = id
  editingBody.value = bodyMd
}

async function saveEdit(): Promise<void> {
  if (!editingId.value) return
  error.value = ''
  try {
    await updateComment.mutateAsync({
      id: editingId.value,
      bodyMd: editingBody.value.trim(),
      entityType: props.entityType,
      entityId: props.entityId,
    })
    editingId.value = null
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Die Änderung blieb ungespeichert.'
  }
}

async function remove(id: string): Promise<void> {
  error.value = ''
  try {
    await deleteComment.mutateAsync({
      id,
      entityType: props.entityType,
      entityId: props.entityId,
    })
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das Löschen hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex gap-4 border-b text-sm">
      <button
        type="button"
        class="-mb-px border-b-2 px-0.5 pb-1.5"
        :class="
          tab === 'kommentare'
            ? 'border-foreground font-medium'
            : 'border-transparent text-muted-foreground'
        "
        @click="tab = 'kommentare'"
      >
        Kommentare
        <span v-if="(comments.data.value ?? []).length">
          ({{ (comments.data.value ?? []).length }})
        </span>
      </button>
      <button
        type="button"
        class="-mb-px border-b-2 px-0.5 pb-1.5"
        :class="
          tab === 'verlauf'
            ? 'border-foreground font-medium'
            : 'border-transparent text-muted-foreground'
        "
        @click="tab = 'verlauf'"
      >
        Verlauf
      </button>
    </div>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>

    <template v-if="tab === 'kommentare'">
      <ul class="space-y-3">
        <li v-for="comment in comments.data.value ?? []" :key="comment.id" class="text-sm">
          <div class="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
            <span class="font-medium text-foreground">
              {{ comment.authorDisplayName ?? 'Unbekannt' }}
            </span>
            <span>{{ formatRelative(comment.createdAt) }}</span>
            <span v-if="comment.updatedAt !== comment.createdAt">bearbeitet</span>
            <template v-if="comment.canEdit && editingId !== comment.id">
              <button
                type="button"
                class="underline-offset-4 hover:underline"
                @click="startEdit(comment.id, comment.bodyMd)"
              >
                Ändern
              </button>
              <button
                type="button"
                class="underline-offset-4 hover:underline"
                @click="remove(comment.id)"
              >
                Löschen
              </button>
            </template>
          </div>

          <form v-if="editingId === comment.id" class="mt-1 space-y-2" @submit.prevent="saveEdit">
            <textarea
              v-model="editingBody"
              rows="3"
              class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
            <div class="flex gap-2">
              <Button type="submit" size="sm" :loading="updateComment.isPending.value">
                Speichern
              </Button>
              <Button type="button" size="sm" variant="ghost" @click="editingId = null">
                Abbrechen
              </Button>
            </div>
          </form>
          <p v-else class="mt-0.5 whitespace-pre-wrap">{{ comment.bodyMd }}</p>
        </li>
      </ul>

      <p v-if="!(comments.data.value ?? []).length" class="text-sm text-muted-foreground">
        Noch keine Kommentare.
      </p>

      <form class="space-y-2" @submit.prevent="submit">
        <textarea
          v-model="draft"
          rows="2"
          placeholder="Kommentar schreiben …"
          class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button
          type="submit"
          size="sm"
          :disabled="!draft.trim()"
          :loading="createComment.isPending.value"
        >
          Kommentieren
        </Button>
      </form>
    </template>

    <template v-else>
      <ol class="space-y-2 text-sm">
        <li v-for="entry in activityEntries" :key="entry.id">
          <div class="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
            <span class="text-foreground">
              {{ entry.actorDisplayName ?? 'System' }}
              {{ ACTIVITY_ACTION_LABELS[entry.action] ?? entry.action }}
            </span>
            <!-- Eine Regeländerung sieht nicht aus wie eine Handänderung. -->
            <RouterLink
              v-if="entry.automationRunId"
              :to="{ name: 'automatisierung-protokoll', query: { lauf: entry.automationRunId } }"
              class="underline underline-offset-2 hover:text-foreground"
            >
              durch Regel »{{ entry.automationRuleName ?? 'gelöschte Regel' }}«
            </RouterLink>
            <span>{{ formatRelative(entry.createdAt) }}</span>
          </div>
          <ul v-if="entry.changes.length" class="mt-0.5 space-y-0.5 text-xs">
            <li v-for="change in entry.changes" :key="change.field" class="text-muted-foreground">
              {{ FIELD_LABELS[change.field] ?? change.field }}:
              {{ formatChangeValue(change.from, change.field) }} →
              {{ formatChangeValue(change.to, change.field) }}
            </li>
          </ul>
        </li>
      </ol>
      <p v-if="!activityEntries.length" class="text-sm text-muted-foreground">Noch kein Verlauf.</p>
    </template>
  </div>
</template>
