import { describe, expect, it } from 'vitest'
import {
  classifyExceptionsAfterRuleChange,
  rekeyExceptions,
  upcomingOverriddenCount,
} from './edit.js'
import type { RecurrenceExceptionLike, RecurrenceSeriesLike } from './types.js'

/**
 * Was mit den Ausnahmen geschieht, wenn sich die ganze Serie ändert.
 *
 * Der stille Fehler, den diese Tests verhindern: eine Ausnahme, deren
 * Schlüssel nach der Änderung auf kein Vorkommen mehr passt. Sie tut dann
 * nichts mehr — der abgesagte Termin ist wieder da, und niemand hat etwas
 * davon gesehen.
 */
const ZONE = 'Europe/Zurich'

function serie(over: Partial<RecurrenceSeriesLike> = {}): RecurrenceSeriesLike {
  return {
    id: 'serie-1',
    entityType: 'EVENT',
    mode: 'RRULE',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    anchorStartAt: new Date('2026-03-02T09:00:00+01:00'),
    anchorEndAt: new Date('2026-03-02T10:00:00+01:00'),
    anchorTimezone: ZONE,
    endsAt: null,
    afterCompletionCount: null,
    afterCompletionUnit: null,
    paddingBeforeMinutes: 0,
    paddingAfterMinutes: 0,
    ...over,
  }
}

function ex(at: string, kind: 'SKIPPED' | 'OVERRIDDEN' = 'SKIPPED'): RecurrenceExceptionLike {
  return {
    seriesId: 'serie-1',
    occurrenceStart: new Date(at),
    kind,
    overrideEntityId: kind === 'OVERRIDDEN' ? 'termin-1' : null,
    overrideStartsAt: kind === 'OVERRIDDEN' ? new Date(at) : null,
    overrideEndsAt: kind === 'OVERRIDDEN' ? new Date(at) : null,
  }
}

describe('rekeyExceptions', () => {
  it('verschiebt den Schlüssel auf die neue Uhrzeit', () => {
    const moves = rekeyExceptions([ex('2026-03-09T09:00:00+01:00')], {
      zone: ZONE,
      newTime: { hour: 14, minute: 30, second: 0 },
    })
    expect(moves).toHaveLength(1)
    expect(moves[0]!.to.toISOString()).toBe(new Date('2026-03-09T14:30:00+01:00').toISOString())
  })

  // Auf der Wanduhr gerechnet, nicht in Minuten: über die Zeitumstellung
  // hinweg sind „zwei Stunden später" nicht immer 120 echte Minuten.
  it('rechnet über die Zeitumstellung hinweg auf der Wanduhr', () => {
    const moves = rekeyExceptions([ex('2026-03-30T09:00:00+02:00')], {
      zone: ZONE,
      newTime: { hour: 11, minute: 0, second: 0 },
    })
    expect(moves[0]!.to.toISOString()).toBe(new Date('2026-03-30T11:00:00+02:00').toISOString())
  })

  // Nichts zu tun heisst: nichts melden. Eine leere Liste hält den
  // Aufrufer davon ab, Zeilen ohne Grund anzufassen.
  it('meldet nichts, wenn die Uhrzeit gleich bleibt', () => {
    expect(
      rekeyExceptions([ex('2026-03-09T09:00:00+01:00')], {
        zone: ZONE,
        newTime: { hour: 9, minute: 0, second: 0 },
      }),
    ).toEqual([])
  })
})

describe('classifyExceptionsAfterRuleChange', () => {
  it('lässt passende Ausnahmen in Ruhe', () => {
    const fate = classifyExceptionsAfterRuleChange(serie(), [ex('2026-03-09T09:00:00+01:00')])
    expect(fate.kept).toHaveLength(1)
    expect(fate.droppedSkips).toHaveLength(0)
    expect(fate.detachedOverrides).toHaveLength(0)
  })

  // Montags gestrichen, danach dienstags: die Streichung unterdrückt nichts
  // mehr und ist gegenstandslos.
  it('verwirft eine gegenstandslose Streichung', () => {
    const geaendert = serie({ rrule: 'FREQ=WEEKLY;BYDAY=TU' })
    const fate = classifyExceptionsAfterRuleChange(geaendert, [ex('2026-03-09T09:00:00+01:00')])
    expect(fate.droppedSkips).toHaveLength(1)
    expect(fate.kept).toHaveLength(0)
  })

  // Ein abweichender Termin dagegen ist ein echter Termin. Er wird aus der
  // Serie gelöst, nicht gelöscht — sonst verschwände er ohne Hinweis.
  it('löst einen abweichenden Termin, statt ihn zu löschen', () => {
    const geaendert = serie({ rrule: 'FREQ=WEEKLY;BYDAY=TU' })
    const fate = classifyExceptionsAfterRuleChange(geaendert, [
      ex('2026-03-09T09:00:00+01:00', 'OVERRIDDEN'),
    ])
    expect(fate.detachedOverrides).toHaveLength(1)
    expect(fate.droppedSkips).toHaveLength(0)
  })

  // Eine kaputte Regel darf keine Daten wegräumen.
  it('fasst bei unlesbarer Regel nichts an', () => {
    const kaputt = serie({ rrule: 'FREQ=WEEKLY;BYSETPOS=-1' })
    const fate = classifyExceptionsAfterRuleChange(kaputt, [
      ex('2026-03-09T09:00:00+01:00'),
      ex('2026-03-16T09:00:00+01:00', 'OVERRIDDEN'),
    ])
    expect(fate.kept).toHaveLength(2)
  })
})

describe('upcomingOverriddenCount', () => {
  it('zählt nur die abweichenden Termine ab jetzt', () => {
    const liste = [
      ex('2026-03-09T09:00:00+01:00', 'OVERRIDDEN'),
      ex('2026-03-23T09:00:00+01:00', 'OVERRIDDEN'),
      ex('2026-03-30T09:00:00+02:00'),
    ]
    expect(upcomingOverriddenCount(liste, new Date('2026-03-16T00:00:00Z'))).toBe(1)
  })
})
