import { computed, ref, watch, type WritableComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * Abfrage und offene Änderungen zu der Abfrage verschmelzen, die geschrieben
 * wird. Leere Werte fallen heraus — ein leerer Filter ist keiner und hat in
 * der Adresse nichts verloren.
 *
 * Als eigene Funktion, weil genau hier ein Fehler still wäre: ein
 * verschluckter Parameter sieht aus wie ein absichtlich zurückgesetzter.
 */
export function mergeQuery(
  routeQuery: Record<string, unknown>,
  pending: Record<string, string | undefined>,
): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const [key, value] of Object.entries({ ...routeQuery, ...pending })) {
    if (typeof value === 'string' && value !== '') merged[key] = value
  }
  return merged
}

/**
 * Was nach einer aufgelösten Navigation noch aussteht.
 *
 * Nur wegzuräumen, was tatsächlich angekommen ist: wer schnell tippt, hat beim
 * Auflösen der ersten Navigation längst weitergeschrieben, und ein pauschales
 * Leeren liesse das zuletzt getippte Zeichen für einen Frame verschwinden.
 */
export function stillPending(
  pending: Record<string, string | undefined>,
  inRoute: (key: string) => string | undefined,
): Record<string, string | undefined> {
  const remaining: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(pending)) {
    if (inRoute(key) !== value) remaining[key] = value
  }
  return remaining
}

/**
 * Filterzustand, der **in** der Adresszeile lebt statt neben ihr.
 *
 * Der Unterschied ist nicht akademisch. Hält eine Ansicht ihren Filter in
 * eigenen `ref`s und schreibt ihn nur zurück, laufen beide auseinander, sobald
 * jemand anderes die Adresse ändert — ein Klick in der Seitenleiste etwa.
 * Genau das passierte: die Seitenleiste navigierte auf `/aufgaben/liste` ohne
 * Abfrage, die Komponente blieb aber gemountet, und danach zeigte die Liste
 * einen Filter, von dem in der Adresse nichts mehr stand. Nach einem Neuladen
 * oder beim Weitergeben des Links war er weg.
 *
 * Hier gibt es diesen zweiten Ort nicht: Lesen heisst aus der Route lesen,
 * Schreiben heisst die Route ändern. Ein Auseinanderlaufen ist damit nicht
 * möglich, nicht nur unwahrscheinlich.
 *
 * Geschrieben wird mit `replace`: eine Filteränderung ist kein Ort, zu dem man
 * zurückkehren will — sonst führte der Zurück-Knopf durch jeden einzelnen
 * Buchstaben des Suchfelds.
 */
export function useQueryState() {
  const route = useRoute()
  const router = useRouter()

  /**
   * Soeben gesetzte Werte, die in der Route noch nicht angekommen sind.
   *
   * Navigation ist asynchron. Ohne diesen Zwischenspeicher läse ein Eingabefeld
   * unmittelbar nach dem Tastendruck noch den alten Wert zurück, und das
   * gerade getippte Zeichen verschwände für einen Frame wieder. Zugleich
   * sammelt er mehrere Änderungen desselben Ticks, die sich sonst gegenseitig
   * verschlucken würden.
   */
  const pending = ref<Record<string, string | undefined>>({})

  const fromRoute = (key: string): string | undefined => {
    const raw = route.query[key]
    return typeof raw === 'string' && raw !== '' ? raw : undefined
  }

  const current = (key: string): string | undefined =>
    key in pending.value ? pending.value[key] : fromRoute(key)

  function patch(changes: Record<string, string | undefined>): void {
    pending.value = { ...pending.value, ...changes }

    void router.replace({ query: mergeQuery(route.query, pending.value) }).then(() => {
      pending.value = stillPending(pending.value, fromRoute)
    })
  }

  // Ein Wechsel der Seite macht jeden offenen Schreibvorgang gegenstandslos.
  watch(
    () => route.path,
    () => {
      pending.value = {}
    },
  )

  /** Ein Textparameter mit Vorgabewert; der Vorgabewert steht nicht in der Adresse. */
  function param<T extends string>(key: string, fallback: T): WritableComputedRef<T> {
    return computed({
      get: () => (current(key) as T | undefined) ?? fallback,
      set: (value) => patch({ [key]: value === fallback ? undefined : value }),
    })
  }

  /** Ein Schalter: gesetzt heisst `1` in der Adresse, sonst gar nichts. */
  function flag(key: string): WritableComputedRef<boolean> {
    return computed({
      get: () => current(key) === '1',
      set: (value) => patch({ [key]: value ? '1' : undefined }),
    })
  }

  return { param, flag, patch, current }
}
