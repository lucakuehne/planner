/**
 * Die Begriffe der Wiederholung.
 *
 * **Instanzen werden nicht materialisiert.** Eine Serie ist eine Regel plus
 * ein Prototyp; die einzelnen Vorkommen entstehen erst beim Lesen eines
 * Zeitfensters. In der Datenbank steht eine Zeile nur dann, wenn ein Vorkommen
 * **abweicht** — verschoben, geändert oder gestrichen. Alles andere wäre ein
 * Kalender, der sich selbst füllt: eine wöchentliche Serie ohne Ende hätte
 * sonst unendlich viele Zeilen, und jede Änderung an der Regel müsste sie alle
 * anfassen.
 */

import type { RecurrenceEntityType, RecurrenceExceptionKind, RecurrenceMode } from '../constants.js'
import type { CalendarUnit } from '../time/wall-clock.js'

/*
 * Die Aufzählungen selbst stehen in `constants.ts`, wo die übrigen
 * Wertebereiche der Anwendung liegen:
 *
 *   RecurrenceMode          RRULE | AFTER_COMPLETION
 *   RecurrenceExceptionKind SKIPPED | OVERRIDDEN
 *   RecurrenceEntityType    TASK | EVENT
 *
 * `RRULE` ist der feste Rhythmus — er steht von vornherein fest und lässt sich
 * für jedes Fenster ausrechnen. `AFTER_COMPLETION` dagegen kennt seinen
 * nächsten Termin erst, wenn abgehakt wird („sechs Wochen nach dem Coiffeur").
 * Eine solche Serie lässt sich nicht vorausberechnen: sie hat immer genau eine
 * offene Instanz.
 *
 * `SKIPPED` heisst, das Vorkommen fällt aus; `OVERRIDDEN`, es findet statt,
 * aber anders — dann gibt es dafür eine echte Zeile.
 */

/**
 * Eine Serie, so weit die Expansion sie kennen muss.
 *
 * Bewusst weniger als die Datenbankzeile: der Prototyp (Titel, Projekt,
 * Beschreibung …) interessiert die Zeitrechnung nicht. Was sie braucht, ist
 * der Anker, die Regel und die Grenze.
 */
export interface RecurrenceSeriesLike {
  id: string
  entityType: RecurrenceEntityType
  mode: RecurrenceMode
  /** Die Regel ohne `DTSTART`. Nur bei `mode === 'RRULE'` gesetzt. */
  rrule: string | null
  /**
   * Beginn des **ersten** Vorkommens.
   *
   * Nicht „irgendwann vor der Serie": `BYDAY=MO` ab einem Mittwoch beginnt am
   * folgenden Montag, aber der Anker bleibt der Mittwoch. Die Regel entscheidet,
   * welche Vorkommen es gibt; der Anker gibt Uhrzeit und Bezugspunkt vor.
   */
  anchorStartAt: Date
  /** Ende des ersten Vorkommens. Die Länge daraus gilt für alle. */
  anchorEndAt: Date
  /**
   * Die Zeitzone, in der die Uhrzeit der Serie gemeint ist.
   *
   * Der Grund, warum die Expansion nicht auf Zeitstempeln rechnen kann: „jeden
   * Montag 09:00" heisst 09:00 **Ortszeit**, und über die Zeitumstellung hinweg
   * ist das ein anderer UTC-Zeitpunkt.
   */
  anchorTimezone: string
  /**
   * Harte Obergrenze der Serie, **exklusiv** — oder `null` für ohne Ende.
   *
   * Hier und nicht als `UNTIL` im Regeltext: ein „ab hier"-Schnitt muss die
   * alte Serie beenden, ohne die Regel neu zu schreiben. Eine Regel neu zu
   * serialisieren heisst, sie stillschweigend zu verändern — aus
   * `FREQ=WEEKLY;BYDAY=MO` wird schnell etwas, das der Benutzer nie eingegeben
   * hat. Die Grenze gehört daneben, nicht hinein.
   */
  endsAt: Date | null
  /** Nur bei `AFTER_COMPLETION`: Anzahl und Einheit des Abstands nach dem Abhaken. */
  afterCompletionCount: number | null
  afterCompletionUnit: CalendarUnit | null
  /**
   * Wie weit eine Instanz **vor** ihrem Beginn Platz belegt — die Reisezeit
   * davor.
   *
   * Sie gehört in die Expansion und nicht erst in die Anzeige: ein Termin, von
   * dem nur die Anfahrt ins abgefragte Fenster ragt, blockiert dort Zeit und
   * muss darum geliefert werden.
   */
  paddingBeforeMinutes: number
  /** Dasselbe nach dem Ende — die Rückfahrt. */
  paddingAfterMinutes: number
}

/**
 * Eine Abweichung, so weit die Expansion sie kennen muss.
 *
 * `occurrenceStart` ist der **ursprüngliche** Beginn aus der Regel und damit
 * der Schlüssel der Instanz. Er ändert sich nie, auch wenn die Instanz
 * verschoben wird — sonst wäre nach dem Verschieben nicht mehr feststellbar,
 * welches Vorkommen ersetzt wurde, und die Regel brächte es ein zweites Mal
 * hervor.
 */
export interface RecurrenceExceptionLike {
  seriesId: string
  occurrenceStart: Date
  kind: RecurrenceExceptionKind
  /** Bei `OVERRIDDEN`: die Zeile, die an die Stelle des Vorkommens tritt. */
  overrideEntityId: string | null
  /** Bei `OVERRIDDEN`: wo die Instanz tatsächlich liegt. */
  overrideStartsAt: Date | null
  overrideEndsAt: Date | null
}

/** Das abgefragte Zeitfenster. `to` ist **exklusiv**. */
export interface RecurrenceWindow {
  from: Date
  to: Date
}

/**
 * Ein einzelnes Vorkommen einer Serie.
 *
 * `occurrenceStart` adressiert es, `startsAt`/`endsAt` sagen, wo es liegt.
 * Bei einer unveränderten Instanz sind beide gleich; bei einer verschobenen
 * gehen sie auseinander, und genau dieser Unterschied ist der Grund für die
 * zwei Felder.
 */
export interface RecurrenceOccurrence {
  /** `<seriesId>@<occurrenceStart als ISO>` — die globale Adresse. */
  instanceKey: string
  seriesId: string
  occurrenceStart: Date
  startsAt: Date
  endsAt: Date
  /** `null`, solange die Instanz nur aus der Regel besteht. */
  overrideEntityId: string | null
  isOverridden: boolean
  /**
   * Liegt das **ursprüngliche** Vorkommen in der Vergangenheit?
   *
   * Bewusst am ursprünglichen und nicht am verschobenen Termin gemessen: eine
   * Instanz, die aus der vergangenen Woche nach vorn verschoben wurde, ist
   * trotzdem die Instanz von letzter Woche.
   */
  isPast: boolean
}

/**
 * Das Ergebnis einer Expansion.
 *
 * `truncated` ist kein Schönheitsfehler, sondern eine Aussage: das Fenster
 * enthält mehr Vorkommen, als ausgeliefert wurden. Eine stillschweigend
 * gekappte Liste liest sich wie eine vollständige, und das ist die
 * gefährlichere Variante.
 */
export interface RecurrenceExpansion {
  occurrences: RecurrenceOccurrence[]
  truncated: boolean
  /**
   * Warum aus dieser Serie nichts zu holen war — sonst `null`.
   *
   * Die Expansion wirft nicht: der Lesepfad des Kalenders darf nicht an einer
   * einzigen kranken Serie scheitern, sonst bliebe der ganze Monat leer statt
   * einer Reihe.
   */
  invalidReason: string | null
}
