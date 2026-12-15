import type { TagDto, TaskFilter, TaskSort } from '@planner/shared'
import { computed, type ComputedRef, type WritableComputedRef } from 'vue'
import { useTags } from '@/api/queries'
import { TAGS_ENABLED } from '@/lib/features'
import { normalizeTaskSort } from '@/lib/task-order'
import { useQueryState } from './useQueryState'

/**
 * Der Aufgabenfilter, den sich Liste, Board und Kalender teilen.
 *
 * Die Ansichten zeigen dieselben Aufgaben in anderer Form — „Tag Haushalt,
 * Erledigte ausgeblendet" muss überall dasselbe bedeuten und einen Wechsel
 * überstehen. Mehrere Kopien dieser Logik würden genau daran auseinanderlaufen.
 *
 * Geordnet wird nach Tags: der Tag in der Adresse (`?tag=…`) ist der
 * Hauptfilter, den auch die Seitenleiste setzt und der Kalender übernimmt.
 *
 * Der Zustand liegt vollständig in der Adresszeile (siehe `useQueryState`);
 * diese Funktion gibt ihm nur Namen und leitet die Abfrage daraus ab.
 *
 * **Einmal je Ansicht aufrufen und weiterreichen**, nicht je Komponente neu:
 * sonst hat jede ihren eigenen Zwischenspeicher für noch nicht angekommene
 * Änderungen, und die Filterleiste zeigt beim Tippen etwas anderes als die
 * Liste darunter.
 */
export interface TaskFilterState {
  query: WritableComputedRef<string>
  tagId: WritableComputedRef<string>
  /** Nur Aufgaben an diesem Ort (möglicher Ort oder Gang-Ort, `?ort=…`). */
  placeId: WritableComputedRef<string>
  includeCompleted: WritableComputedRef<boolean>
  /** Standard ist die eigene Reihenfolge (`manual`); sie steht nicht in der Adresse. */
  sort: WritableComputedRef<TaskSort>
  /** Liste nach dem ersten Tag gruppieren (`?gruppe=tag`). */
  groupByTag: WritableComputedRef<boolean>
  /** Der fertige Filter für `useTasks`. */
  filter: ComputedRef<TaskFilter>
  tags: ComputedRef<TagDto[]>
  /** Der Tag aus der Adresse — für Überschrift und Farbe. */
  activeTag: ComputedRef<TagDto | undefined>
}

export function useTaskFilter(): TaskFilterState {
  const { param, flag, patch, current } = useQueryState()
  const tagsQuery = useTags(TAGS_ENABLED)

  const query = param('q', '')
  const tagId = param('tag', '')
  const placeId = param('ort', '')
  const includeCompleted = flag('erledigt')
  // Eigene Reihenfolge ist Standard (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
  // E7). «priority» aus alten Adressen und Unbekanntes lesen sich als sie.
  const rawSort = param<string>('sort', 'manual')
  const sort = computed({
    get: () => normalizeTaskSort(rawSort.value),
    set: (value: TaskSort) => {
      rawSort.value = value
    },
  }) as WritableComputedRef<TaskSort>

  // Die Gruppierung trägt einen sprechenden Wert statt einer 1 — die Adresse
  // soll lesbar bleiben, wenn später nach Status oder Ort gruppiert
  // werden kann.
  const groupByTag = computed({
    get: () => current('gruppe') === 'tag',
    set: (value: boolean) => patch({ gruppe: value ? 'tag' : undefined }),
  }) as WritableComputedRef<boolean>

  const tags = computed(() => tagsQuery.data.value ?? [])
  const activeTag = computed(() => tags.value.find((tag) => tag.id === tagId.value))

  const filter = computed<TaskFilter>(() => ({
    ...(query.value.trim() ? { query: query.value.trim() } : {}),
    ...(tagId.value ? { tagIds: [tagId.value] } : {}),
    ...(placeId.value ? { placeId: placeId.value } : {}),
    includeCompleted: includeCompleted.value,
    topLevelOnly: true,
    sort: sort.value,
    limit: 200,
  }))

  return { query, tagId, placeId, includeCompleted, sort, groupByTag, filter, tags, activeTag }
}
