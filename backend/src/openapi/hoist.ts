/**
 * Hebt die Teilschemata rekursiver Verträge in `components.schemas`.
 *
 * Zod legt ein rekursives Schema — der Bedingungsbaum einer Regel — beim
 * Erzeugen der JSON-Schema-Form unter `definitions` ab und verweist mit
 * `#/definitions/…` darauf. Eingebettet in eine OpenAPI-Beschreibung zeigt
 * dieser Verweis ins Leere: die Wurzel des Dokuments hat kein `definitions`.
 * Der generierte Frontend-Client machte daraus `unknown`, und eine Änderung
 * am Baum bräche den Frontend-Build nicht mehr.
 *
 * **Getrennte Namen je Richtung.** Eingabe und Ausgabe erzeugen
 * nachweislich verschiedene Inhalte (die Ausgabe trägt
 * `additionalProperties: false`). Derselbe Name mit abweichendem Inhalt
 * wäre ein stiller Widerspruch — deshalb `ConditionNodeInput` und
 * `ConditionNodeOutput`, und bei einem echten Zusammenstoss bricht der
 * Emitter ab, statt eine der beiden Fassungen zu verlieren.
 */

type Json = unknown

const registry = new Map<string, Json>()

/** Richtung, aus der ein Schema stammt — sie steckt im Namen. */
export type SchemaDirection = 'Input' | 'Output'

function rewriteRefs(node: Json, rename: ReadonlyMap<string, string>): Json {
  if (Array.isArray(node)) return node.map((entry) => rewriteRefs(entry, rename))
  if (node === null || typeof node !== 'object') return node

  const out: Record<string, Json> = {}
  for (const [key, value] of Object.entries(node as Record<string, Json>)) {
    if (key === '$ref' && typeof value === 'string') {
      const match = /^#\/(?:definitions|\$defs)\/(.+)$/.exec(value)
      const ziel = match ? rename.get(match[1]!) : undefined
      out[key] = ziel ? `#/components/schemas/${ziel}` : value
      continue
    }
    out[key] = rewriteRefs(value, rename)
  }
  return out
}

/**
 * Nimmt ein von Zod erzeugtes Schema, hebt seine `definitions` in die
 * Sammlung und gibt das Schema mit umgeschriebenen Verweisen zurück.
 */
export function hoistDefinitions(
  schema: Record<string, Json>,
  direction: SchemaDirection,
): Record<string, Json> {
  const defs = (schema.definitions ?? schema.$defs) as Record<string, Json> | undefined
  if (!defs) return schema

  const rename = new Map(Object.keys(defs).map((name) => [name, `${name}${direction}`]))

  for (const [name, content] of Object.entries(defs)) {
    const ziel = rename.get(name)!
    const umgeschrieben = rewriteRefs(content, rename)
    const vorhanden = registry.get(ziel)
    if (vorhanden !== undefined && JSON.stringify(vorhanden) !== JSON.stringify(umgeschrieben)) {
      throw new Error(
        `OpenAPI-Schema „${ziel}" wird mit zwei verschiedenen Inhalten erzeugt. ` +
          'Zwei Zod-Schemata tragen denselben meta.id.',
      )
    }
    registry.set(ziel, umgeschrieben)
  }

  const rest: Record<string, Json> = { ...schema }
  delete rest.definitions
  delete rest.$defs
  return rewriteRefs(rest, rename) as Record<string, Json>
}

/** Alle gehobenen Teilschemata, nach Namen sortiert — damit die Datei stabil bleibt. */
export function hoistedSchemas(): Record<string, Json> {
  return Object.fromEntries([...registry.entries()].sort(([a], [b]) => a.localeCompare(b)))
}
