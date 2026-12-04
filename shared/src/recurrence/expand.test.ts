import { describe, expect, it } from 'vitest'
import {
  countOccurrences,
  endsAtForCount,
  expandSeries,
  MAX_OCCURRENCES_PER_WINDOW,
  nextOccurrences,
} from './expand.js'
import { instanceKeyOf } from './instance-key.js'
import type { RecurrenceExceptionLike, RecurrenceSeriesLike, RecurrenceWindow } from './types.js'

/**
 * Die Expansion von Serien.
 *
 * Die Zeiten stehen bewusst als ISO-Text **mit Zonenversatz** in den Tests und
 * nicht als gerechnete Werte: `+01:00` und `+02:00` machen sichtbar, dass die
 * Zeitumstellung gemeint ist. Eine Erwartung, die selbst gerechnet wird, prüft
 * am Ende nur, ob zweimal derselbe Fehler herauskommt.
 *
 * Europe/Zurich 2026: Sommerzeit vom 29.03. 02:00 bis 25.10. 03:00.
 */
const ZONE = 'Europe/Zurich'

const NOW = new Date('2026-01-01T00:00:00Z')

function serie(over: Partial<RecurrenceSeriesLike> = {}): RecurrenceSeriesLike {
  return {
    id: 'serie-1',
    entityType: 'EVENT',
    mode: 'RRULE',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    anchorStartAt: new Date('2026-03-23T09:00:00+01:00'),
    anchorEndAt: new Date('2026-03-23T10:00:00+01:00'),
    anchorTimezone: ZONE,
    endsAt: null,
    afterCompletionCount: null,
    afterCompletionUnit: null,
    paddingBeforeMinutes: 0,
    paddingAfterMinutes: 0,
    ...over,
  }
}

function fenster(from: string, to: string): RecurrenceWindow {
  return { from: new Date(from), to: new Date(to) }
}

function starts(
  series: RecurrenceSeriesLike,
  window: RecurrenceWindow,
  ex: RecurrenceExceptionLike[] = [],
) {
  return expandSeries(series, ex, window, NOW).occurrences.map((o) => o.startsAt.toISOString())
}

// ── Die Zeitumstellung ───────────────────────────────────────────────────────

describe('Zeitumstellung', () => {
  // Der Kern der ganzen Übung: „jeden Montag 09:00" ist eine Aussage über die
  // Ortszeit. Über die Umstellung hinweg verschiebt sich der UTC-Zeitpunkt um
  // eine Stunde — die Uhrzeit auf der Wanduhr aber nicht.
  it('hält die Ortszeit über die Frühjahrsumstellung konstant', () => {
    const list = starts(serie(), fenster('2026-03-23T00:00:00Z', '2026-04-14T00:00:00Z'))
    expect(list).toEqual([
      new Date('2026-03-23T09:00:00+01:00').toISOString(),
      new Date('2026-03-30T09:00:00+02:00').toISOString(),
      new Date('2026-04-06T09:00:00+02:00').toISOString(),
      new Date('2026-04-13T09:00:00+02:00').toISOString(),
    ])
    // Zur Sicherheit auch in reiner UTC-Schreibweise: 08:00Z wird zu 07:00Z.
    expect(list[0]).toBe('2026-03-23T08:00:00.000Z')
    expect(list[1]).toBe('2026-03-30T07:00:00.000Z')
  })

  it('hält die Ortszeit über die Herbstumstellung konstant', () => {
    const s = serie({
      anchorStartAt: new Date('2026-10-19T09:00:00+02:00'),
      anchorEndAt: new Date('2026-10-19T10:00:00+02:00'),
    })
    const list = starts(s, fenster('2026-10-19T00:00:00Z', '2026-11-03T00:00:00Z'))
    expect(list).toEqual([
      '2026-10-19T07:00:00.000Z',
      '2026-10-26T08:00:00.000Z',
      '2026-11-02T08:00:00.000Z',
    ])
  })

  // 02:30 gibt es am Umstellungssonntag im Frühling nicht. Der Plan verlangt
  // Auflösung nach vorn — die Instanz fällt also auf 03:30 und nicht weg.
  it('löst eine nicht existierende Ortszeit vorwärts auf', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-03-28T02:30:00+01:00'),
      anchorEndAt: new Date('2026-03-28T03:00:00+01:00'),
    })
    const list = starts(s, fenster('2026-03-28T00:00:00Z', '2026-03-31T00:00:00Z'))
    expect(list).toEqual([
      new Date('2026-03-28T02:30:00+01:00').toISOString(),
      // 02:30 existiert nicht -> 03:30 Sommerzeit.
      new Date('2026-03-29T03:30:00+02:00').toISOString(),
      new Date('2026-03-30T02:30:00+02:00').toISOString(),
    ])
  })

  // 02:30 gibt es am Umstellungssonntag im Herbst zweimal. Der Plan verlangt
  // das erste Vorkommen, also noch Sommerzeit.
  it('nimmt bei einer doppelten Ortszeit das erste Vorkommen', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-10-24T02:30:00+02:00'),
      anchorEndAt: new Date('2026-10-24T03:00:00+02:00'),
    })
    const list = starts(s, fenster('2026-10-25T00:00:00Z', '2026-10-26T00:00:00Z'))
    expect(list).toEqual([new Date('2026-10-25T02:30:00+02:00').toISOString()])
    expect(list[0]).toBe('2026-10-25T00:30:00.000Z')
  })

  // Nominale Dauer bei den Tagen: zwei Tage bleiben zwei Tage, auch wenn
  // einer davon 23 Stunden hat. Ein mehrtägiger Termin endet sonst nach der
  // Umstellung plötzlich eine Stunde früher auf der Uhr.
  it('behält bei einem mehrtägigen Termin die Endzeit auf der Wanduhr', () => {
    const s = serie({
      rrule: 'FREQ=WEEKLY;BYDAY=SA',
      anchorStartAt: new Date('2026-03-21T10:00:00+01:00'),
      anchorEndAt: new Date('2026-03-23T10:00:00+01:00'),
    })
    const result = expandSeries(s, [], fenster('2026-03-28T00:00:00Z', '2026-03-29T00:00:00Z'), NOW)
    expect(result.occurrences).toHaveLength(1)
    // Samstag 28.03. 10:00 (Winterzeit) bis Montag 30.03. 10:00 (Sommerzeit):
    // 47 echte Stunden, aber auf der Wanduhr weiterhin zwei Tage.
    expect(result.occurrences[0]!.startsAt.toISOString()).toBe(
      new Date('2026-03-28T10:00:00+01:00').toISOString(),
    )
    expect(result.occurrences[0]!.endsAt.toISOString()).toBe(
      new Date('2026-03-30T10:00:00+02:00').toISOString(),
    )
  })

  // Die Gegenprobe, und zugleich die Festlegung: der Zeitanteil unterhalb
  // eines Tages ist EXAKT, nicht nominal. So schreibt es RFC 5545 vor, und so
  // ist es auch richtig — ein Termin über die Umstellungsnacht dauert wirklich
  // eine Stunde weniger, und diese Länge gilt dann für die ganze Serie.
  it('rechnet den Zeitanteil unterhalb eines Tages exakt', () => {
    const s = serie({
      rrule: 'FREQ=WEEKLY;BYDAY=SA',
      anchorStartAt: new Date('2026-03-28T22:00:00+01:00'),
      anchorEndAt: new Date('2026-03-29T10:00:00+02:00'),
    })
    const result = expandSeries(s, [], fenster('2026-04-04T00:00:00Z', '2026-04-05T00:00:00Z'), NOW)
    expect(result.occurrences).toHaveLength(1)
    // Der Anker dauerte 11 echte Stunden. Also dauert auch die Folgeinstanz
    // 11 Stunden und endet um 09:00, nicht um 10:00.
    expect(result.occurrences[0]!.endsAt.toISOString()).toBe(
      new Date('2026-04-05T09:00:00+02:00').toISOString(),
    )
  })
})

// ── Das Fenster ──────────────────────────────────────────────────────────────

describe('Fenster', () => {
  // Der Grund für das erweiterte Absuchen: wer nur ab Fensterbeginn sucht,
  // verliert jeden Termin, der davor beginnt und hineinragt.
  it('nimmt einen Termin mit, der vor dem Fenster beginnt und hineinragt', () => {
    const s = serie({
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      anchorStartAt: new Date('2026-06-01T22:00:00+02:00'),
      anchorEndAt: new Date('2026-06-02T02:00:00+02:00'),
    })
    // Fenster beginnt erst um Mitternacht, der Termin um 22:00 des Vortages.
    const list = starts(s, fenster('2026-06-02T00:00:00+02:00', '2026-06-03T00:00:00+02:00'))
    expect(list).toEqual([new Date('2026-06-01T22:00:00+02:00').toISOString()])
  })

  it('lässt einen Termin weg, der genau an der oberen Grenze beginnt', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-06-01T10:00:00+02:00'),
      anchorEndAt: new Date('2026-06-01T11:00:00+02:00'),
    })
    const list = starts(s, fenster('2026-06-01T00:00:00+02:00', '2026-06-02T10:00:00+02:00'))
    expect(list).toEqual([new Date('2026-06-01T10:00:00+02:00').toISOString()])
  })

  // Reisezeit belegt Zeit. Ein Termin, von dem nur die Anfahrt ins Fenster
  // ragt, blockiert dort den Kalender und muss deshalb geliefert werden.
  it('nimmt einen Termin mit, der nur über seinen Vorlaufpuffer hineinragt', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-06-02T10:00:00+02:00'),
      anchorEndAt: new Date('2026-06-02T11:00:00+02:00'),
      paddingBeforeMinutes: 45,
    })
    // Fenster endet um 09:30; der Termin beginnt um 10:00, die Anfahrt um 09:15.
    const list = starts(s, fenster('2026-06-02T08:00:00+02:00', '2026-06-02T09:30:00+02:00'))
    expect(list).toEqual([new Date('2026-06-02T10:00:00+02:00').toISOString()])
  })

  it('nimmt einen Termin mit, der nur über seinen Nachlaufpuffer hineinragt', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-06-02T10:00:00+02:00'),
      anchorEndAt: new Date('2026-06-02T11:00:00+02:00'),
      paddingAfterMinutes: 45,
    })
    // Fenster beginnt um 11:30; der Termin endet um 11:00, die Rückfahrt um 11:45.
    const list = starts(s, fenster('2026-06-02T11:30:00+02:00', '2026-06-02T20:00:00+02:00'))
    expect(list).toEqual([new Date('2026-06-02T10:00:00+02:00').toISOString()])
  })

  it('lässt ihn ohne Puffer weg', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-06-02T10:00:00+02:00'),
      anchorEndAt: new Date('2026-06-02T11:00:00+02:00'),
    })
    expect(starts(s, fenster('2026-06-02T11:30:00+02:00', '2026-06-02T20:00:00+02:00'))).toEqual([])
  })

  it('nimmt einen punktförmigen Termin am unteren Rand mit', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-06-01T10:00:00+02:00'),
      anchorEndAt: new Date('2026-06-01T10:00:00+02:00'),
    })
    const list = starts(s, fenster('2026-06-01T10:00:00+02:00', '2026-06-02T00:00:00+02:00'))
    expect(list).toEqual([new Date('2026-06-01T10:00:00+02:00').toISOString()])
  })
})

// ── Ausnahmen ────────────────────────────────────────────────────────────────

describe('Ausnahmen', () => {
  const s = serie()
  const mo = (iso: string): Date => new Date(iso)

  it('entfernt eine gestrichene Instanz', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: mo('2026-03-30T09:00:00+02:00'),
        kind: 'SKIPPED',
        overrideEntityId: null,
        overrideStartsAt: null,
        overrideEndsAt: null,
      },
    ]
    const list = starts(s, fenster('2026-03-23T00:00:00Z', '2026-04-07T00:00:00Z'), ex)
    expect(list).toEqual([
      new Date('2026-03-23T09:00:00+01:00').toISOString(),
      new Date('2026-04-06T09:00:00+02:00').toISOString(),
    ])
  })

  // Der Serienanker wandert nicht mit: die Regel bleibt, was sie war.
  it('verträgt das Streichen der ersten Instanz', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: mo('2026-03-23T09:00:00+01:00'),
        kind: 'SKIPPED',
        overrideEntityId: null,
        overrideStartsAt: null,
        overrideEndsAt: null,
      },
    ]
    const list = starts(s, fenster('2026-03-01T00:00:00Z', '2026-04-07T00:00:00Z'), ex)
    expect(list).toEqual([
      new Date('2026-03-30T09:00:00+02:00').toISOString(),
      new Date('2026-04-06T09:00:00+02:00').toISOString(),
    ])
  })

  it('ersetzt eine verschobene Instanz an ihrem neuen Platz', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: mo('2026-03-30T09:00:00+02:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: 'termin-7',
        overrideStartsAt: mo('2026-04-01T14:00:00+02:00'),
        overrideEndsAt: mo('2026-04-01T15:00:00+02:00'),
      },
    ]
    const result = expandSeries(s, ex, fenster('2026-03-23T00:00:00Z', '2026-04-07T00:00:00Z'), NOW)
    expect(result.occurrences.map((o) => o.startsAt.toISOString())).toEqual([
      new Date('2026-03-23T09:00:00+01:00').toISOString(),
      new Date('2026-04-01T14:00:00+02:00').toISOString(),
      new Date('2026-04-06T09:00:00+02:00').toISOString(),
    ])
    const verschoben = result.occurrences[1]!
    expect(verschoben.isOverridden).toBe(true)
    expect(verschoben.overrideEntityId).toBe('termin-7')
    // Der Schlüssel bleibt der ursprüngliche Termin — sonst zeigte jeder ältere
    // Verweis nach dem Verschieben ins Leere.
    expect(verschoben.instanceKey).toBe(instanceKeyOf(s.id, mo('2026-03-30T09:00:00+02:00')))
  })

  // Der meistübersehene Fall, wörtlich aus dem Plan.
  it('holt eine Instanz herein, deren Original ausserhalb des Fensters liegt', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: mo('2026-06-01T09:00:00+02:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: 'termin-9',
        overrideStartsAt: mo('2026-03-25T14:00:00+01:00'),
        overrideEndsAt: mo('2026-03-25T15:00:00+01:00'),
      },
    ]
    const list = starts(s, fenster('2026-03-23T00:00:00Z', '2026-03-27T00:00:00Z'), ex)
    expect(list).toEqual([
      new Date('2026-03-23T09:00:00+01:00').toISOString(),
      new Date('2026-03-25T14:00:00+01:00').toISOString(),
    ])
  })

  it('lässt eine Instanz weg, die aus dem Fenster heraus verschoben wurde', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: mo('2026-03-30T09:00:00+02:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: 'termin-8',
        overrideStartsAt: mo('2026-04-20T09:00:00+02:00'),
        overrideEndsAt: mo('2026-04-20T10:00:00+02:00'),
      },
    ]
    const list = starts(s, fenster('2026-03-23T00:00:00Z', '2026-04-01T00:00:00Z'), ex)
    expect(list).toEqual([new Date('2026-03-23T09:00:00+01:00').toISOString()])
  })

  it('ignoriert Ausnahmen einer fremden Serie', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: 'andere-serie',
        occurrenceStart: mo('2026-03-30T09:00:00+02:00'),
        kind: 'SKIPPED',
        overrideEntityId: null,
        overrideStartsAt: null,
        overrideEndsAt: null,
      },
    ]
    const list = starts(s, fenster('2026-03-23T00:00:00Z', '2026-04-01T00:00:00Z'), ex)
    expect(list).toHaveLength(2)
  })

  // Eine Überschreibung ohne echte Zeile kann nicht angezeigt werden - und sie
  // darf auch nicht als unveränderte Instanz zurückfallen, sonst stünde ein
  // Termin da, den jemand gerade weggeändert hat.
  it('lässt eine Überschreibung ohne Zeiten ganz weg', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: mo('2026-03-30T09:00:00+02:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: null,
        overrideStartsAt: null,
        overrideEndsAt: null,
      },
    ]
    const list = starts(s, fenster('2026-03-23T00:00:00Z', '2026-04-01T00:00:00Z'), ex)
    expect(list).toEqual([new Date('2026-03-23T09:00:00+01:00').toISOString()])
  })
})

// ── Grenzen der Serie ────────────────────────────────────────────────────────

describe('Grenzen', () => {
  it('lehnt ein Ende im Regeltext ab', () => {
    // Zwei Wahrheiten über dasselbe: das Ende steht an der Serie, nie im Text.
    const s = serie({ rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20260203T080000Z' })
    const result = expandSeries(s, [], fenster('2026-01-01T00:00:00Z', '2026-03-01T00:00:00Z'), NOW)
    expect(result.occurrences).toEqual([])
    expect(result.invalidReason).toMatch(/UNTIL/)
  })

  it('beendet die Serie an der harten Grenze, ohne die Regel anzufassen', () => {
    const s = serie({ endsAt: new Date('2026-04-06T09:00:00+02:00') })
    const list = starts(s, fenster('2026-03-23T00:00:00Z', '2026-05-01T00:00:00Z'))
    // Die Grenze ist exklusiv: die Instanz genau darauf gehört nicht mehr dazu.
    expect(list).toEqual([
      new Date('2026-03-23T09:00:00+01:00').toISOString(),
      new Date('2026-03-30T09:00:00+02:00').toISOString(),
    ])
  })

  // „Endet nach drei Terminen" wird beim Speichern zu einem Zeitpunkt. Die
  // Rückrichtung muss genau dieselbe Anzahl ergeben.
  it('setzt eine Anzahl in eine Grenze um und wieder zurück', () => {
    const s = serie()
    const grenze = endsAtForCount(s, 3)
    expect(grenze).not.toBeNull()

    const begrenzt = serie({ endsAt: grenze })
    expect(starts(begrenzt, fenster('2026-03-01T00:00:00Z', '2026-06-01T00:00:00Z'))).toHaveLength(
      3,
    )
    expect(countOccurrences(begrenzt, grenze as Date)).toBe(3)
  })

  it('setzt auch über die Zeitumstellung hinweg genau die verlangte Anzahl', () => {
    const s = serie({
      anchorStartAt: new Date('2026-03-23T09:00:00+01:00'),
      anchorEndAt: new Date('2026-03-23T10:00:00+01:00'),
    })
    const grenze = endsAtForCount(s, 5) as Date
    expect(
      starts(serie({ endsAt: grenze }), fenster('2026-03-01T00:00:00Z', '2026-06-01T00:00:00Z')),
    ).toHaveLength(5)
  })

  // Monatlich am 31. überspringt die kurzen Monate — so schreibt es RFC 5545
  // vor, und alles andere wäre geraten.
  it('überspringt bei „monatlich am 31." die kurzen Monate', () => {
    const s = serie({
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=31',
      anchorStartAt: new Date('2026-01-31T09:00:00+01:00'),
      anchorEndAt: new Date('2026-01-31T10:00:00+01:00'),
    })
    const list = starts(s, fenster('2026-01-01T00:00:00Z', '2026-08-01T00:00:00Z'))
    expect(list).toEqual([
      new Date('2026-01-31T09:00:00+01:00').toISOString(),
      new Date('2026-03-31T09:00:00+02:00').toISOString(),
      new Date('2026-05-31T09:00:00+02:00').toISOString(),
      new Date('2026-07-31T09:00:00+02:00').toISOString(),
    ])
  })

  it('kappt eine Serie ohne Ende und sagt es', () => {
    const s = serie({
      rrule: 'FREQ=DAILY',
      anchorStartAt: new Date('2026-01-01T09:00:00+01:00'),
      anchorEndAt: new Date('2026-01-01T10:00:00+01:00'),
    })
    const result = expandSeries(s, [], fenster('2026-01-01T00:00:00Z', '2031-01-01T00:00:00Z'), NOW)
    expect(result.occurrences).toHaveLength(MAX_OCCURRENCES_PER_WINDOW)
    expect(result.truncated).toBe(true)
  })

  it('meldet nichts gekappt, solange alles hineinpasst', () => {
    const result = expandSeries(
      serie(),
      [],
      fenster('2026-03-23T00:00:00Z', '2026-04-07T00:00:00Z'),
      NOW,
    )
    expect(result.truncated).toBe(false)
  })

  // Der Lesepfad des Kalenders darf an einer einzigen kranken Serie nicht
  // scheitern — sonst bliebe der ganze Monat leer statt einer Reihe.
  it('meldet eine unlesbare Regel, statt zu werfen', () => {
    const s = serie({ rrule: 'FREQ=WEEKLY;BYSETPOS=-1' })
    const result = expandSeries(s, [], fenster('2026-03-01T00:00:00Z', '2026-04-01T00:00:00Z'), NOW)
    expect(result.occurrences).toEqual([])
    expect(result.invalidReason).toMatch(/BYSETPOS/)
  })
})

// ── „X nach Erledigung" ──────────────────────────────────────────────────────

describe('Modus AFTER_COMPLETION', () => {
  // Eine solche Serie kennt ihren nächsten Termin nicht, bevor abgehakt wird.
  // Sie darf deshalb nichts vorausrechnen — sonst stünden Termine im Kalender,
  // die noch niemand ausgelöst hat.
  it('rechnet nichts voraus', () => {
    const s = serie({
      mode: 'AFTER_COMPLETION',
      rrule: null,
      afterCompletionCount: 6,
      afterCompletionUnit: 'WEEK',
    })
    expect(starts(s, fenster('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z'))).toEqual([])
  })

  it('zeigt aber seine materialisierten Instanzen', () => {
    const s = serie({
      mode: 'AFTER_COMPLETION',
      rrule: null,
      afterCompletionCount: 6,
      afterCompletionUnit: 'WEEK',
    })
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: s.id,
        occurrenceStart: new Date('2026-04-01T09:00:00+02:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: 'aufgabe-3',
        overrideStartsAt: new Date('2026-04-01T09:00:00+02:00'),
        overrideEndsAt: new Date('2026-04-01T10:00:00+02:00'),
      },
    ]
    expect(starts(s, fenster('2026-04-01T00:00:00Z', '2026-04-02T00:00:00Z'), ex)).toEqual([
      new Date('2026-04-01T09:00:00+02:00').toISOString(),
    ])
  })
})

// ── Die Vorschau ─────────────────────────────────────────────────────────────

describe('nextOccurrences', () => {
  it('liefert die nächsten Vorkommen ab einem Zeitpunkt', () => {
    const list = nextOccurrences(serie(), [], new Date('2026-04-01T00:00:00Z'), 3, NOW)
    expect(list.map((o) => o.startsAt.toISOString())).toEqual([
      new Date('2026-04-06T09:00:00+02:00').toISOString(),
      new Date('2026-04-13T09:00:00+02:00').toISOString(),
      new Date('2026-04-20T09:00:00+02:00').toISOString(),
    ])
  })

  it('überspringt Gestrichenes und zeigt Verschobenes an seinem neuen Platz', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: 'serie-1',
        occurrenceStart: new Date('2026-04-06T09:00:00+02:00'),
        kind: 'SKIPPED',
        overrideEntityId: null,
        overrideStartsAt: null,
        overrideEndsAt: null,
      },
      {
        seriesId: 'serie-1',
        occurrenceStart: new Date('2026-04-13T09:00:00+02:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: 'termin-2',
        overrideStartsAt: new Date('2026-04-15T18:00:00+02:00'),
        overrideEndsAt: new Date('2026-04-15T19:00:00+02:00'),
      },
    ]
    const list = nextOccurrences(serie(), ex, new Date('2026-04-01T00:00:00Z'), 2, NOW)
    expect(list.map((o) => o.startsAt.toISOString())).toEqual([
      new Date('2026-04-15T18:00:00+02:00').toISOString(),
      new Date('2026-04-20T09:00:00+02:00').toISOString(),
    ])
  })

  it('endet an der harten Grenze, auch wenn weniger als gewünscht herauskommt', () => {
    const s = serie({ endsAt: new Date('2026-04-14T00:00:00Z') })
    const list = nextOccurrences(s, [], new Date('2026-04-01T00:00:00Z'), 5, NOW)
    expect(list).toHaveLength(2)
  })

  it('liefert für „X nach Erledigung" nichts', () => {
    const s = serie({
      mode: 'AFTER_COMPLETION',
      rrule: null,
      afterCompletionCount: 1,
      afterCompletionUnit: 'WEEK',
    })
    expect(nextOccurrences(s, [], new Date('2026-01-01T00:00:00Z'), 5, NOW)).toEqual([])
  })
})

// ── Vergangen oder nicht ─────────────────────────────────────────────────────

describe('isPast', () => {
  const JETZT = new Date('2026-03-31T12:00:00+02:00')

  it('richtet sich nach dem Zeitpunkt der Instanz', () => {
    const result = expandSeries(
      serie(),
      [],
      fenster('2026-03-23T00:00:00Z', '2026-04-14T00:00:00Z'),
      JETZT,
    )
    expect(result.occurrences.map((o) => o.isPast)).toEqual([true, true, false, false])
  })

  // Am ursprünglichen Termin gemessen, nicht am verschobenen: eine Instanz,
  // die aus der vergangenen Woche nach vorn gezogen wurde, ist trotzdem die
  // Instanz von letzter Woche.
  it('richtet sich auch bei einer Verschiebung nach dem ursprünglichen Termin', () => {
    const ex: RecurrenceExceptionLike[] = [
      {
        seriesId: 'serie-1',
        occurrenceStart: new Date('2026-03-23T09:00:00+01:00'),
        kind: 'OVERRIDDEN',
        overrideEntityId: 'termin-5',
        overrideStartsAt: new Date('2026-04-08T09:00:00+02:00'),
        overrideEndsAt: new Date('2026-04-08T10:00:00+02:00'),
      },
    ]
    const result = expandSeries(
      serie(),
      ex,
      fenster('2026-04-07T00:00:00Z', '2026-04-09T00:00:00Z'),
      JETZT,
    )
    expect(result.occurrences).toHaveLength(1)
    expect(result.occurrences[0]!.isPast).toBe(true)
  })
})
