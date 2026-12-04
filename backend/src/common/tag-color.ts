import type { TaggableEntityType } from '@planner/shared'

/**
 * Die Farbe eines Objekts: die seines ersten Tags, nach Name.
 *
 * Seit es keine Projekte mehr gibt, ordnen und färben Tags. Ein Objekt mit
 * mehreren Tags braucht trotzdem genau **eine** Farbe für den Kalender —
 * die des alphabetisch ersten, damit sie nicht davon abhängt, in welcher
 * Reihenfolge jemand die Tags gesetzt hat. Ohne Tag: `null`, die Oberfläche
 * zeigt dann die neutrale Farbe.
 *
 * Als SQL-Teilabfrage für die Ladepfade (eine Spalte `color` je Zeile) und
 * als Funktion für Objekte ohne Zeile (gerechnete Serieninstanzen).
 */
export function tagColorSql(entityType: TaggableEntityType, idExpression: string): string {
  return `(SELECT tcol.color FROM taggables txcol
             JOIN tags tcol ON tcol.id = txcol.tag_id
            WHERE txcol.entity_type = '${entityType}' AND txcol.entity_id = ${idExpression}
            ORDER BY lower(tcol.name), tcol.id
            LIMIT 1)`
}

/** Dieselbe Regel ohne Datenbank — für Tag-Ids aus einem Serienprototyp. */
export function firstTagColor(
  tagIds: readonly string[],
  tags: ReadonlyMap<string, { name: string; color: string }>,
): string | null {
  const known = tagIds
    .map((id) => ({ id, tag: tags.get(id) }))
    .filter((entry): entry is { id: string; tag: { name: string; color: string } } =>
      Boolean(entry.tag),
    )
    .sort(
      (a, b) =>
        a.tag.name.toLowerCase().localeCompare(b.tag.name.toLowerCase()) ||
        a.id.localeCompare(b.id),
    )
  return known[0]?.tag.color ?? null
}
