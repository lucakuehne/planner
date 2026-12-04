import { describe, expect, it } from 'vitest'
import type { EventStatus } from '../constants.js'
import type { PlainDate } from '../time/timezone.js'
import { computeDayLoad, type ScheduledEvent, type TimeBlockLike } from './day-load.js'
import type { CapacityProfile } from './profile.js'

/**
 * Die Tagesauslastung.
 *
 * Der Plan benennt die Fälle, an denen solche Rechnungen scheitern, und die
 * stehen hier zuerst: Vereinigung statt Summe, mehrtägige Termine an ihren
 * drei Tagen, die ganztägige Abwesenheit, und der Unterschied zwischen
 * „keine Obergrenze" und „Obergrenze null".
 *
 * Der letzte Block stammt aus einer systematischen Grenzfallanalyse, in der
 * jede Erwartung einzeln nachgerechnet wurde. Ein falscher Erwartungswert,
 * der als Test festgeschrieben wird, macht den Fehler dauerhaft — das ist
 * schlimmer als kein Test.
 */

const ZONE = 'Europe/Zurich'

/** Ein zeitgebundener Termin; Zeiten in **Ortszeit** (Sommerzeit, +02:00). */
function event(
  id: string,
  day: PlainDate,
  from: string,
  to: string,
  over: Partial<ScheduledEvent> = {},
): ScheduledEvent {
  return {
    id,
    startsAt: new Date(`${day}T${from}:00+02:00`),
    endsAt: new Date(`${day}T${to}:00+02:00`),
    isAllDay: false,
    startDate: null,
    endDate: null,
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
    status: 'PLANNED' as EventStatus,
    blocksCapacity: false,
    ...over,
  }
}

function allDay(
  id: string,
  from: PlainDate,
  to: PlainDate,
  blocksCapacity: boolean,
): ScheduledEvent {
  return {
    id,
    startsAt: new Date(`${from}T00:00:00+02:00`),
    endsAt: new Date(`${to}T00:00:00+02:00`),
    isAllDay: true,
    startDate: from,
    endDate: to,
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
    status: 'PLANNED' as EventStatus,
    blocksCapacity,
  }
}

function block(id: string, day: PlainDate, from: string, to: string): TimeBlockLike {
  return {
    id,
    startsAt: new Date(`${day}T${from}:00+02:00`),
    endsAt: new Date(`${day}T${to}:00+02:00`),
  }
}

/** Ein Termin oder Block aus reinen UTC-Zeitstempeln — für die Umstellungstage. */
function utcEvent(id: string, startIso: string, endIso: string): ScheduledEvent {
  return {
    ...event(id, '2026-01-01', '00:00', '00:00'),
    id,
    startsAt: new Date(startIso),
    endsAt: new Date(endIso),
  }
}

/** Acht Stunden an jedem Wochentag. */
const ACHT_STUNDEN: CapacityProfile = {
  slots: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, minutes: 480 })),
}

// Der 03.09.2026 ist ein Donnerstag, mitten in der Sommerzeit.
const TAG: PlainDate = '2026-09-03'

describe('Belegung', () => {
  it('zählt einen Termin, der keine Zeit belegt, nicht', () => {
    // Ein Lieferfenster von 08–18 Uhr ist kein Arbeitstag.
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        event('fenster', TAG, '08:00', '18:00', { busy: false }),
        event('arzt', TAG, '10:00', '11:00'),
      ],
    })
    expect(load.occupiedMinutes).toBe(60)
    expect(load.segments.map((s) => s.id)).toEqual(['arzt'])
  })

  it('lässt eine Abwesenheit mit «belegt keine Zeit» trotzdem den Tag nehmen', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [{ ...allDay('ferien', TAG, '2026-09-04', true), busy: false }],
      globalProfile: ACHT_STUNDEN,
    })
    expect(load.capacityMinutes).toBe(0)
  })

  it('zählt einen Termin ohne Angabe zu «belegt» wie bisher', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('alt', TAG, '09:00', '10:00', { busy: undefined })],
    })
    expect(load.occupiedMinutes).toBe(60)
  })

  it('zählt die Vereinigungsmenge, nicht die Summe', () => {
    // Zwei Termine à 2 h, die sich 1 h überlappen: 09–11 und 10–12.
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '09:00', '11:00'), event('b', TAG, '10:00', '12:00')],
    })
    expect(load.occupiedMinutes).toBe(180)
  })

  it('behandelt Berührung nicht als Überschneidung', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '09:00', '10:00'), event('b', TAG, '10:00', '11:00')],
    })
    expect(load.occupiedMinutes).toBe(120)
  })

  it('rechnet den Reisezeit-Puffer mit', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        event('a', TAG, '09:00', '10:00', { travelBeforeMinutes: 30, travelAfterMinutes: 15 }),
      ],
    })
    expect(load.occupiedMinutes).toBe(105)
  })

  it('lässt sich überlappende Puffer nicht doppelt zählen', () => {
    // 09:00–10:00 mit 30 min Nachlauf, 10:15–11:00 mit 30 min Vorlauf: die
    // Vereinigung läuft durchgehend von 09:00 bis 11:00.
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        event('a', TAG, '09:00', '10:00', { travelAfterMinutes: 30 }),
        event('b', TAG, '10:15', '11:00', { travelBeforeMinutes: 30 }),
      ],
    })
    expect(load.occupiedMinutes).toBe(120)
  })

  it('ignoriert nicht durchgeführte Termine', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        event('a', TAG, '09:00', '10:00'),
        event('b', TAG, '14:00', '16:00', { status: 'NOT_COMPLETED' as EventStatus }),
      ],
    })
    expect(load.occupiedMinutes).toBe(60)
    expect(load.segments.map((segment) => segment.id)).toEqual(['a'])
  })

  it('zählt provisorische und durchgeführte Termine voll', () => {
    // Provisorisch blockiert die Zeit — sonst plant man darüber hinweg und hat
    // bei der Bestätigung einen Konflikt.
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        event('a', TAG, '09:00', '10:00', { status: 'PROVISIONAL' as EventStatus }),
        event('b', TAG, '11:00', '12:00', { status: 'COMPLETED' as EventStatus }),
      ],
    })
    expect(load.occupiedMinutes).toBe(120)
  })

  it('zählt Zeitblöcke wie Termine', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '09:00', '10:00')],
      timeBlocks: [block('z1', TAG, '14:00', '15:30')],
    })
    expect(load.occupiedMinutes).toBe(150)
    expect(load.segments.map((segment) => segment.kind)).toEqual(['EVENT', 'TIME_BLOCK'])
  })

  it('zählt einen Zeitblock nicht doppelt, der unter einem Termin liegt', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '09:00', '12:00')],
      timeBlocks: [block('z1', TAG, '10:00', '11:00')],
    })
    expect(load.occupiedMinutes).toBe(180)
  })

  it('ignoriert einen Termin ausserhalb des Tages', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', '2026-09-05', '09:00', '10:00')],
    })
    expect(load.occupiedMinutes).toBe(0)
    expect(load.segments).toHaveLength(0)
  })

  it('ignoriert einen Termin ohne Dauer', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '09:00', '09:00')],
    })
    expect(load.occupiedMinutes).toBe(0)
  })
})

describe('mehrtägige Termine', () => {
  // Der Fall aus dem Plan: Di 22:00 bis Do 03:00 ergibt 120 / 1440 / 180.
  const langer = event('lang', '2026-09-01', '22:00', '22:00')
  langer.endsAt = new Date('2026-09-03T03:00:00+02:00')

  it('schneidet am ersten Tag auf die Reststunden zu', () => {
    const load = computeDayLoad({ day: '2026-09-01', zone: ZONE, events: [langer] })
    expect(load.occupiedMinutes).toBe(120)
  })

  it('belegt den vollen Zwischentag', () => {
    const load = computeDayLoad({ day: '2026-09-02', zone: ZONE, events: [langer] })
    expect(load.occupiedMinutes).toBe(1440)
  })

  it('schneidet am letzten Tag auf die Anfangsstunden zu', () => {
    const load = computeDayLoad({ day: '2026-09-03', zone: ZONE, events: [langer] })
    expect(load.occupiedMinutes).toBe(180)
  })
})

describe('Kapazität', () => {
  it('meldet keine Obergrenze, wenn keine hinterlegt ist', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '08:00', '20:00')],
    })
    // Zwölf Stunden verplant — aber ohne hinterlegtes Profil gibt es nichts
    // zu überschreiten. Eine Warnung ohne Bezugsgrösse wäre Lärm.
    expect(load.capacityMinutes).toBeNull()
    expect(load.isOverloaded).toBe(false)
  })

  it('warnt, sobald die Obergrenze gerissen wird', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [event('a', TAG, '08:00', '17:00')],
    })
    expect(load.capacityMinutes).toBe(480)
    expect(load.occupiedMinutes).toBe(540)
    expect(load.isOverloaded).toBe(true)
  })

  it('warnt nicht, wenn die Obergrenze genau erreicht ist', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [event('a', TAG, '08:00', '16:00')],
    })
    expect(load.occupiedMinutes).toBe(480)
    expect(load.isOverloaded).toBe(false)
  })

  it('setzt die Kapazität bei ganztägiger Abwesenheit auf null', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [allDay('ferien', TAG, TAG, true)],
    })
    expect(load.capacityMinutes).toBe(0)
    // Die Abwesenheit selbst belegt nichts — sie nimmt den Tag weg.
    expect(load.occupiedMinutes).toBe(0)
    expect(load.isOverloaded).toBe(false)
  })

  it('macht einen Termin während einer Abwesenheit zur Überlastung', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [allDay('ferien', TAG, TAG, true), event('a', TAG, '09:00', '10:00')],
    })
    expect(load.capacityMinutes).toBe(0)
    expect(load.occupiedMinutes).toBe(60)
    expect(load.isOverloaded).toBe(true)
  })

  it('lässt einen ganztägigen Termin ohne Abwesenheit die Kapazität unberührt', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [allDay('konferenz', TAG, TAG, false)],
    })
    expect(load.capacityMinutes).toBe(480)
    // Auch er erzeugt keine Belegung — sonst füllte er mit 1440 Minuten den
    // Tag und erdrückte jede andere Zahl.
    expect(load.occupiedMinutes).toBe(0)
  })
})

describe('Zeitumstellung', () => {
  // Europe/Zurich: der letzte Sonntag im März hat 23 Stunden (1380 min), der
  // letzte Sonntag im Oktober 25 (1500 min). Beides sind Sonntage, ISO 7.
  const FRUEHJAHR: PlainDate = '2026-03-29'
  const HERBST: PlainDate = '2026-10-25'

  const GANZTAGS: CapacityProfile = {
    slots: [{ weekday: 7, minutes: 1440 }],
  }

  it('kürzt die Obergrenze auf die tatsächliche Tageslänge', () => {
    // 24 Stunden lassen sich an einem 23-Stunden-Tag nicht zusagen.
    const load = computeDayLoad({ day: FRUEHJAHR, zone: ZONE, globalProfile: GANZTAGS, events: [] })
    expect(load.capacityMinutes).toBe(1380)
  })

  it('lässt die Obergrenze am langen Tag unverändert', () => {
    // 1440 von 1500 möglichen Minuten — hier greift die Kürzung nicht.
    const load = computeDayLoad({ day: HERBST, zone: ZONE, globalProfile: GANZTAGS, events: [] })
    expect(load.capacityMinutes).toBe(1440)
  })

  it('belegt am kurzen Tag höchstens 1380 Minuten', () => {
    const ganzerTag = utcEvent('a', '2026-03-29T00:00:00+01:00', '2026-03-30T00:00:00+02:00')
    expect(
      computeDayLoad({ day: FRUEHJAHR, zone: ZONE, events: [ganzerTag] }).occupiedMinutes,
    ).toBe(1380)
  })

  it('belegt am langen Tag bis zu 1500 Minuten', () => {
    const ganzerTag = utcEvent('a', '2026-10-25T00:00:00+02:00', '2026-10-26T00:00:00+01:00')
    expect(computeDayLoad({ day: HERBST, zone: ZONE, events: [ganzerTag] }).occupiedMinutes).toBe(
      1500,
    )
  })

  it('erkennt volle Belegung am kurzen Tag nicht als Überlastung', () => {
    const load = computeDayLoad({
      day: FRUEHJAHR,
      zone: ZONE,
      globalProfile: GANZTAGS,
      events: [utcEvent('a', '2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z')],
    })
    // 1380 belegt gegen 1380 Kapazität: Gleichstand ist keine Überschreitung.
    expect(load.occupiedMinutes).toBe(1380)
    expect(load.capacityMinutes).toBe(1380)
    expect(load.isOverloaded).toBe(false)
  })

  it('zählt die übersprungene Stunde nicht mit', () => {
    // 01:00 bis 03:00 Ortszeit im Frühjahr: dazwischen liegt keine Stunde
    // 02:xx, die Uhr springt. Real vergangen ist genau eine Stunde.
    const load = computeDayLoad({
      day: FRUEHJAHR,
      zone: ZONE,
      events: [utcEvent('sprung', '2026-03-29T00:00:00Z', '2026-03-29T01:00:00Z')],
    })
    expect(load.occupiedMinutes).toBe(60)
  })

  it('zählt die doppelte Stunde einfach mit', () => {
    // 02:00 bis 03:00 Ortszeit im Herbst gibt es zweimal. Wer von der ersten
    // 02:00 bis zur zweiten 03:00 belegt ist, hat zwei Stunden verbracht.
    // Bewusst mit UTC-Zeitstempeln: eine mehrdeutige lokale Uhrzeit würde die
    // Auflösungsregel von Luxon prüfen statt diese Funktion.
    const load = computeDayLoad({
      day: HERBST,
      zone: ZONE,
      events: [utcEvent('doppelt', '2026-10-25T00:00:00Z', '2026-10-25T02:00:00Z')],
    })
    expect(load.occupiedMinutes).toBe(120)
  })
})

describe('Fälle aus der Grenzfallanalyse', () => {
  it('lässt eine Abwesenheit an einem anderen Tag die Kapazität unberührt', () => {
    // Der Kalender reicht die Terminliste des GANZEN Fensters an jeden Tag.
    // Ohne Prüfung auf die eigenen Tage nähme eine Abwesenheit in der
    // übernächsten Woche schon heute die Kapazität — genau so war es.
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [
        allDay('ferien', '2026-09-10', '2026-09-12', true),
        event('a', TAG, '09:00', '10:00'),
      ],
    })
    expect(load.capacityMinutes).toBe(480)
    expect(load.isOverloaded).toBe(false)
  })

  it('nimmt die Kapazität an jedem Tag der mehrtägigen Abwesenheit', () => {
    for (const tag of ['2026-09-10', '2026-09-11', '2026-09-12'] as PlainDate[]) {
      const load = computeDayLoad({
        day: tag,
        zone: ZONE,
        globalProfile: ACHT_STUNDEN,
        events: [allDay('ferien', '2026-09-10', '2026-09-12', true)],
      })
      expect(load.capacityMinutes, tag).toBe(0)
    }
  })

  it('lässt eine nicht durchgeführte Abwesenheit die Kapazität unberührt', () => {
    const abgesagt = allDay('ferien', TAG, TAG, true)
    abgesagt.status = 'NOT_COMPLETED' as EventStatus
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      globalProfile: ACHT_STUNDEN,
      events: [abgesagt],
    })
    expect(load.capacityMinutes).toBe(480)
  })

  it('wählt den Wochentag nach dem lokalen Datum, nicht nach der UTC-Zeit', () => {
    // startOfLocalDay('2026-03-29') ist 2026-03-28T23:00Z — in UTC ein
    // SAMSTAG. Wer den Wochentag aus dem Zeitstempel ableitet, greift das
    // falsche Profil, und zwar an jedem Tag des Jahres.
    const nurSonntag: CapacityProfile = {
      slots: [{ weekday: 7, minutes: 480 }],
    }
    const load = computeDayLoad({
      day: '2026-03-29',
      zone: ZONE,
      globalProfile: nurSonntag,
      events: [],
    })
    expect(load.capacityMinutes).toBe(480)
  })

  it('schneidet einen mehrtägigen Termin auch über die Umstellung richtig zu', () => {
    // Das Plan-Beispiel 120/1440/180 gilt nur für Normaltage. Wer 1440 für
    // „voll enthaltene Tage" fest verdrahtet, liegt an zwei Tagen im Jahr falsch.
    const lang = utcEvent('lang', '2026-03-28T21:00:00Z', '2026-03-30T01:00:00Z')
    const minuten = (['2026-03-28', '2026-03-29', '2026-03-30'] as PlainDate[]).map(
      (tag) => computeDayLoad({ day: tag, zone: ZONE, events: [lang] }).occupiedMinutes,
    )
    expect(minuten).toEqual([120, 1380, 180])
  })

  it('führt Termine und Zeitblöcke in EINE gemeinsame Vereinigung', () => {
    // Zwei getrennte Rechnungen ergäben 60 + 60 = 120. Richtig sind 90.
    const load = computeDayLoad({
      day: '2026-03-29',
      zone: ZONE,
      events: [utcEvent('e', '2026-03-29T00:00:00Z', '2026-03-29T01:00:00Z')],
      timeBlocks: [
        {
          id: 'z',
          startsAt: new Date('2026-03-29T00:30:00Z'),
          endsAt: new Date('2026-03-29T01:30:00Z'),
        },
      ],
    })
    expect(load.occupiedMinutes).toBe(90)
    // Die Segmente bleiben getrennt: sie sagen, WER belegt.
    expect(load.segments).toHaveLength(2)
  })

  it('lässt einen Zeitblock in der übersprungenen Stunde folgenlos', () => {
    // 02:00 und 03:00 Ortszeit lösen am 29.03. beide auf denselben Zeitpunkt
    // auf — der Block hat Länge null und darf weder zählen noch werfen.
    const load = computeDayLoad({
      day: '2026-03-29',
      zone: ZONE,
      events: [],
      timeBlocks: [
        {
          id: 'z',
          startsAt: new Date('2026-03-29T01:00:00Z'),
          endsAt: new Date('2026-03-29T01:00:00Z'),
        },
      ],
    })
    expect(load.occupiedMinutes).toBe(0)
    expect(load.segments).toHaveLength(0)
  })

  it('zieht die Reisezeit eines Termins in den Vortag', () => {
    // Termin am 04.09. um 00:30 mit 60 Minuten Anfahrt: eine halbe Stunde
    // davon fällt auf den 03.09.
    const nachts = event('a', '2026-09-04', '00:30', '01:30', { travelBeforeMinutes: 60 })
    expect(computeDayLoad({ day: TAG, zone: ZONE, events: [nachts] }).occupiedMinutes).toBe(30)
    expect(
      computeDayLoad({ day: '2026-09-04', zone: ZONE, events: [nachts] }).occupiedMinutes,
    ).toBe(90)
  })

  it('belegt einen Termin ohne Dauer trotzdem, wenn er Reisezeit hat', () => {
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        event('a', TAG, '09:00', '09:00', { travelBeforeMinutes: 15, travelAfterMinutes: 15 }),
      ],
    })
    expect(load.occupiedMinutes).toBe(30)
  })

  it('hält die Summe der Segmentminuten absichtlich über der Belegung', () => {
    // Zwei Termine, die sich überlappen: die Segmente nennen beide voll, die
    // Belegung zählt die Überlappung einmal. Das ist kein Fehler, sondern die
    // Trennung von „wer belegt" und „wie viel ist belegt".
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [event('a', TAG, '09:00', '11:00'), event('b', TAG, '10:00', '12:00')],
    })
    const summe = load.segments.reduce((total, segment) => total + segment.minutes, 0)
    expect(summe).toBe(240)
    expect(load.occupiedMinutes).toBe(180)
  })

  it('rundet die Belegung einmal am Ende, nicht je Block', () => {
    // 45:30 und 14:30 sind zusammen exakt eine Stunde. Einzeln gerundet
    // ergäben sie 46 + 15 = 61.
    const load = computeDayLoad({
      day: TAG,
      zone: ZONE,
      events: [
        utcEvent('a', '2026-09-03T07:00:00Z', '2026-09-03T07:45:30Z'),
        utcEvent('b', '2026-09-03T09:00:00Z', '2026-09-03T09:14:30Z'),
      ],
    })
    expect(load.occupiedMinutes).toBe(60)
  })

  it('nimmt die Tagesgrenzen aus der übergebenen Zeitzone', () => {
    // Derselbe Termin, zwei Zonen: in Zürich liegt er am 03.09., in Tokio
    // schon am 04.09.
    const spaet = utcEvent('a', '2026-09-03T21:00:00Z', '2026-09-03T22:00:00Z')
    expect(computeDayLoad({ day: TAG, zone: ZONE, events: [spaet] }).occupiedMinutes).toBe(60)
    expect(computeDayLoad({ day: TAG, zone: 'Asia/Tokyo', events: [spaet] }).occupiedMinutes).toBe(
      0,
    )
  })
})
