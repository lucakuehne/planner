import { describe, expect, it } from 'vitest'
import { endsAtForCount } from './expand.js'
import { firstOccurrenceStart, planSeriesSplit, previousOccurrenceStart } from './split.js'
import type { RecurrenceExceptionLike, RecurrenceSeriesLike } from './types.js'

/**
 * Der Schnitt durch eine Serie.
 *
 * Geprüft wird vor allem, was nach dem Schnitt **nicht** passiert: keine
 * doppelte Instanz an der Nahtstelle, keine verlorene Ausnahme, keine
 * Ursprungsserie ohne ein einziges Vorkommen.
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

/** Die Montage im März 2026 als echte Zeitpunkte. */
const MO = {
  '02': new Date('2026-03-02T09:00:00+01:00'),
  '09': new Date('2026-03-09T09:00:00+01:00'),
  '16': new Date('2026-03-16T09:00:00+01:00'),
  '23': new Date('2026-03-23T09:00:00+01:00'),
  '30': new Date('2026-03-30T09:00:00+02:00'),
}

function skip(at: Date): RecurrenceExceptionLike {
  return {
    seriesId: 'serie-1',
    occurrenceStart: at,
    kind: 'SKIPPED',
    overrideEntityId: null,
    overrideStartsAt: null,
    overrideEndsAt: null,
  }
}

function override(at: Date, to: Date): RecurrenceExceptionLike {
  return {
    seriesId: 'serie-1',
    occurrenceStart: at,
    kind: 'OVERRIDDEN',
    overrideEntityId: 'termin-1',
    overrideStartsAt: to,
    overrideEndsAt: new Date(to.getTime() + 60 * 60_000),
  }
}

describe('planSeriesSplit', () => {
  // Die Grenze ist exklusiv: die Instanz vor dem Schnitt überlebt in der alten
  // Serie, die Schnittinstanz selbst beginnt die neue.
  it('legt die Grenze genau auf die Schnittinstanz', () => {
    const plan = planSeriesSplit(serie(), [], MO['16'])
    expect(plan.originalEndsAt).toEqual(MO['16'])
    expect(plan.consumedCount).toBe(2)
    expect(plan.originalBecomesEmpty).toBe(false)
  })

  // „Ab hier" auf der ersten Instanz ist in Wahrheit „alle" — sonst bliebe
  // eine Serie ohne ein einziges Vorkommen zurück.
  it('erkennt einen Schnitt am Anfang', () => {
    const plan = planSeriesSplit(serie(), [], MO['02'])
    expect(plan.consumedCount).toBe(0)
    expect(plan.originalBecomesEmpty).toBe(true)
  })

  it('teilt die Ausnahmen an der Naht auf', () => {
    const ex = [skip(MO['09']), override(MO['23'], new Date('2026-03-25T14:00:00+01:00'))]
    const plan = planSeriesSplit(serie(), ex, MO['16'])
    expect(plan.keptExceptions.map((e) => e.occurrenceStart)).toEqual([MO['09']])
    expect(plan.movedExceptions.map((e) => e.occurrenceStart)).toEqual([MO['23']])
    expect(plan.exceptionAtCut).toBeNull()
  })

  // Der Sonderfall aus dem Plan: „ab hier" auf einer bereits abweichenden
  // Instanz. Die Abweichung wird vom Schnitt überholt und gehört weder
  // hierhin noch dorthin.
  it('hebt eine Ausnahme genau auf dem Schnitt heraus', () => {
    const ex = [override(MO['16'], new Date('2026-03-18T14:00:00+01:00'))]
    const plan = planSeriesSplit(serie(), ex, MO['16'])
    expect(plan.exceptionAtCut?.overrideEntityId).toBe('termin-1')
    expect(plan.movedExceptions).toEqual([])
    expect(plan.keptExceptions).toEqual([])
  })

  it('vererbt ein bestehendes Ende an die neue Serie', () => {
    const ende = new Date('2026-05-01T00:00:00Z')
    expect(planSeriesSplit(serie({ endsAt: ende }), [], MO['16']).newEndsAt).toEqual(ende)
  })

  // Der klassische Fehler, der hier gar nicht entstehen kann: weil das Ende
  // nie als COUNT im Regeltext steht, gibt es nichts zurückzurechnen.
  it('lässt eine „nach vier Terminen"-Serie über den Schnitt hinweg vier bleiben', () => {
    const begrenzt = serie({ endsAt: endsAtForCount(serie(), 4) })
    const plan = planSeriesSplit(begrenzt, [], MO['16'])
    // Zwei vor dem Schnitt, und die neue Serie erbt dieselbe Grenze — die
    // restlichen zwei liegen davor.
    expect(plan.consumedCount).toBe(2)
    expect(plan.newEndsAt).toEqual(begrenzt.endsAt)
  })
})

describe('firstOccurrenceStart', () => {
  it('nennt das erste Vorkommen', () => {
    expect(firstOccurrenceStart(serie(), [])).toEqual(MO['02'])
  })

  // Wurde die ursprünglich erste Instanz gestrichen, ist die zweite die erste.
  it('überspringt eine gestrichene erste Instanz', () => {
    expect(firstOccurrenceStart(serie(), [skip(MO['02'])])).toEqual(MO['09'])
  })

  it('überspringt auch mehrere gestrichene am Stück', () => {
    expect(firstOccurrenceStart(serie(), [skip(MO['02']), skip(MO['09'])])).toEqual(MO['16'])
  })

  it('liefert nichts, wenn die Grenze vor dem ersten Vorkommen liegt', () => {
    const s = serie({ endsAt: new Date('2026-03-01T00:00:00Z') })
    expect(firstOccurrenceStart(s, [])).toBeNull()
  })

  it('liefert für „X nach Erledigung" nichts', () => {
    const s = serie({
      mode: 'AFTER_COMPLETION',
      rrule: null,
      afterCompletionCount: 6,
      afterCompletionUnit: 'WEEK',
    })
    expect(firstOccurrenceStart(s, [])).toBeNull()
  })
})

describe('previousOccurrenceStart', () => {
  it('nennt das Vorkommen davor', () => {
    expect(previousOccurrenceStart(serie(), [], MO['16'])).toEqual(MO['09'])
  })

  it('überspringt ein gestrichenes Vorkommen davor', () => {
    expect(previousOccurrenceStart(serie(), [skip(MO['09'])], MO['16'])).toEqual(MO['02'])
  })

  // Genau der Fall, in dem „dieser und alle folgenden" wie „alle" wirken muss:
  // es bliebe nichts übrig, was die Ursprungsserie noch enthielte.
  it('liefert nichts, wenn alle Vorgänger gestrichen sind', () => {
    expect(previousOccurrenceStart(serie(), [skip(MO['02']), skip(MO['09'])], MO['16'])).toBeNull()
  })

  it('liefert für die erste Instanz nichts', () => {
    expect(previousOccurrenceStart(serie(), [], MO['02'])).toBeNull()
  })
})
