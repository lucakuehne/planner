<script setup lang="ts">
import { NEUTRAL_COLOR, TRASH_PATHS, type TrashEntityType } from '@planner/shared'
import { computed, ref } from 'vue'
import { ApiError } from '@/api/client'
import {
  useEmptyTrash,
  usePurgeFromTrash,
  useRestoreFromTrash,
  useTrash,
  type TrashTarget,
} from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { formatDate, formatRelative } from '@/composables/useFormat'
import { TAGS_ENABLED } from '@/lib/features'
import { placeUsageText } from '@/lib/places'

/**
 * Papierkorb über Aufgaben, Termine, Artikel, Sendungen und Läden.
 *
 * Das einzige Sicherheitsnetz der Anwendung: es gibt bewusst weder Backup
 * noch Export, also ist ein versehentliches Löschen genau 30 Tage lang
 * umkehrbar — danach nicht mehr. Deshalb steht das Verfallsdatum an jedem
 * Eintrag und nicht nur in der Hilfe.
 */
const trash = useTrash()
const restore = useRestoreFromTrash()
const purge = usePurgeFromTrash()
const emptyTrash = useEmptyTrash()

const error = ref('')
const confirmEmpty = ref(false)

const entries = computed(() => trash.data.value ?? [])

const TYPE_LABELS: Record<TrashEntityType, string> = {
  TASK: 'Aufgabe',
  EVENT: 'Termin',
  PROCUREMENT_ITEM: 'Artikel',
  SHIPMENT: 'Sendung',
  SHOP: 'Ort',
}

/**
 * Der Pfad erwartet die Mehrzahl, die Daten liefern den Typ in Grossbuchstaben.
 * Die Zuordnung steht einmal in `shared` — dieselbe, nach der der Server den
 * Pfad wieder zurückliest.
 */
const pathFor = (entityType: TrashEntityType): TrashTarget => TRASH_PATHS[entityType]

async function run(action: () => Promise<unknown>): Promise<void> {
  error.value = ''
  try {
    await action()
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-6 sm:py-10">
    <header class="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Papierkorb</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          Gelöschtes bleibt 30 Tage wiederherstellbar und verschwindet danach endgültig.
        </p>
      </div>

      <div v-if="entries.length" class="flex gap-2">
        <Button v-if="!confirmEmpty" variant="outline" size="sm" @click="confirmEmpty = true">
          Papierkorb leeren
        </Button>
        <template v-else>
          <Button variant="ghost" size="sm" @click="confirmEmpty = false">Abbrechen</Button>
          <Button
            variant="destructive"
            size="sm"
            :loading="emptyTrash.isPending.value"
            @click="run(() => emptyTrash.mutateAsync()).then(() => (confirmEmpty = false))"
          >
            {{ entries.length }} endgültig löschen
          </Button>
        </template>
      </div>
    </header>

    <p v-if="error" class="mb-3 text-sm text-destructive">{{ error }}</p>

    <p v-if="trash.isPending.value" class="text-sm text-muted-foreground">Wird geladen …</p>

    <p
      v-else-if="!entries.length"
      class="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground"
    >
      Der Papierkorb ist leer.
    </p>

    <Card v-else>
      <div
        v-for="entry in entries"
        :key="`${entry.entityType}-${entry.entityId}`"
        class="flex flex-wrap items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
      >
        <span
          v-if="TAGS_ENABLED"
          class="size-2.5 shrink-0 rounded-full"
          :style="{ backgroundColor: entry.color ?? NEUTRAL_COLOR }"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm">
            {{ entry.title }}
            <span v-if="entry.parentTitle" class="text-xs text-muted-foreground">
              — Unteraufgabe von {{ entry.parentTitle }}
            </span>
            <span
              v-if="placeUsageText(entry.placeUsage)"
              class="text-xs text-muted-foreground"
              title="Dort steht der Ort weiter, grau. Wiederherstellen macht ihn wieder normal."
            >
              — {{ placeUsageText(entry.placeUsage) }}
            </span>
          </p>
          <p class="mt-0.5 text-xs text-muted-foreground">
            {{ TYPE_LABELS[entry.entityType] ?? entry.entityType }} · gelöscht
            {{ formatRelative(entry.deletedAt) }} · verfällt am
            {{ formatDate(entry.purgeAt) }}
          </p>
        </div>

        <div class="flex shrink-0 gap-1">
          <Button
            size="sm"
            variant="outline"
            :disabled="restore.isPending.value"
            @click="
              run(() =>
                restore.mutateAsync({
                  entityType: pathFor(entry.entityType),
                  entityId: entry.entityId,
                }),
              )
            "
          >
            Wiederherstellen
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="text-destructive"
            :disabled="purge.isPending.value"
            @click="
              run(() =>
                purge.mutateAsync({
                  entityType: pathFor(entry.entityType),
                  entityId: entry.entityId,
                }),
              )
            "
          >
            Endgültig
          </Button>
        </div>
      </div>
    </Card>
  </div>
</template>
