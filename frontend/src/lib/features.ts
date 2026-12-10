import { NEUTRAL_COLOR } from '@planner/shared'
import type { LocationQuery, RouteLocationNormalized, RouteLocationRaw } from 'vue-router'

/**
 * Schalter für Teile der Oberfläche, die es im Datenmodell gibt, die aber
 * gerade niemand braucht.
 *
 * **Tags** (10.12.2026): Sie kosteten in jeder Zeile Platz — auch ohne Tag
 * stand bei jeder Aufgabe ein grauer Punkt — und wurden nicht benutzt. Die
 * Oberfläche zeigt sie deshalb nirgends mehr: keine Seitenleiste, kein
 * Auswahlfeld in den Formularen, keine Punkte, kein Filter, kein Abschnitt in
 * den Einstellungen. **Daten und Server bleiben unverändert**; vorhandene Tags
 * an Einträgen überstehen jedes Bearbeiten, weil die Formulare die Werte des
 * Eintrags unverändert zurückschicken. Zurück kommt alles mit `true` hier.
 */
export const TAGS_ENABLED: boolean = false

/**
 * Die Farbe, in der ein Eintrag gezeichnet wird.
 *
 * Die `color` vom Server ist die Farbe des ersten Tags. Ohne sichtbare Tags
 * verriete sie einen Tag, den man weder sieht noch ändern kann: ein diktierter
 * Termin mit Tag stünde farbig im Kalender, ein von Hand angelegter grau.
 * Darum zeichnet die Oberfläche dann alles in der neutralen Farbe.
 */
export function entryColor(color: string | null | undefined, enabled: boolean = TAGS_ENABLED) {
  return (enabled ? color : null) ?? NEUTRAL_COLOR
}

/** Das Feld, unter dem Aufgaben und Termine ihre Tags tragen. */
const TAG_FIELD = 'tagIds'

/**
 * Die Adresse ohne Tag-Filter — oder `null`, wenn nichts zu entfernen ist.
 *
 * Lesezeichen und `?weiter=` offener Anmeldevorgänge tragen noch `?tag=…`
 * und `?gruppe=tag`. Ohne sichtbaren Tag wäre das ein unsichtbarer Filter:
 * die Liste zeigte weniger, und nichts auf der Seite verriete, warum.
 */
export function withoutTagQuery(
  query: LocationQuery,
  enabled: boolean = TAGS_ENABLED,
): LocationQuery | null {
  if (enabled) return null
  const hasTag = 'tag' in query
  const groupsByTag = query.gruppe === 'tag'
  if (!hasTag && !groupsByTag) return null
  const { tag: _tag, ...rest } = query
  if (groupsByTag) delete rest.gruppe
  return rest
}

/**
 * Navigations-Guard: leitet eine Adresse mit Tag-Filter auf dieselbe ohne um.
 *
 * Bewusst **ohne** `replace`: Eine Umleitung im Guard gehört zur selben
 * Navigation, die alte Adresse landet nie im Verlauf. `replace: true` machte
 * aus einem `push` ein Ersetzen — und verschluckte die Seite davor, «Zurück»
 * sprang eine Seite zu weit (Test in `features.spec.ts`).
 */
export function tagQueryGuard(
  to: Pick<RouteLocationNormalized, 'path' | 'query' | 'hash'>,
): RouteLocationRaw | true {
  const query = withoutTagQuery(to.query)
  return query ? { path: to.path, query, hash: to.hash } : true
}

/**
 * Der Verlauf eines Eintrags ohne Tag-Änderungen.
 *
 * Ein Eintrag, dessen einzige Änderung die Tags waren, fällt ganz weg — sonst
 * stünde «… hat bearbeitet» ohne sichtbaren Grund im Verlauf.
 */
export function withoutTagChanges<E extends { changes: readonly { field: string }[] }>(
  entries: readonly E[],
  enabled: boolean = TAGS_ENABLED,
): E[] {
  if (enabled) return [...entries]
  return entries.flatMap((entry) => {
    if (!entry.changes.some((change) => change.field === TAG_FIELD)) return [entry]
    const changes = entry.changes.filter((change) => change.field !== TAG_FIELD)
    return changes.length ? [{ ...entry, changes }] : []
  })
}

/**
 * Felder, die ein Regel-Editor zur **Auswahl** anbietet.
 *
 * Ohne Tags fällt `tagIds` aus der Auswahl — ausser es ist schon benutzt:
 * eine bestehende Regel muss weiterhin zeigen, worauf sie sich bezieht, sonst
 * stünde im Auswahlfeld still ein anderes Feld.
 */
export function offeredFields<T>(
  fields: readonly T[],
  keyOf: (field: T) => string,
  inUse: readonly string[] = [],
  enabled: boolean = TAGS_ENABLED,
): T[] {
  if (enabled) return [...fields]
  return fields.filter((field) => keyOf(field) !== TAG_FIELD || inUse.includes(TAG_FIELD))
}
