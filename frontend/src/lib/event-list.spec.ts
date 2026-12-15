import type { EventDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { endsAtMidnight, eventDates, eventListWindows, groupEventsByDay } from './event-list'

/** Ein Termin mit allem, was die Liste nicht braucht, auf Vorgabe. */
function termin(overrides: Partial<EventDto> & Pick<EventDto, 'id' | 'title'>): EventDto {
  return {
    entityId: overrides.id,
    seriesId: null,
    seriesOccurrenceStart: null,
    recurrence: null,
    color: null,
    descriptionMd: null,
    location: null,
    placeId: null,
    placeDeleted: false,
    startsAt: '2026-12-10T08:00:00.000Z',
    endsAt: '2026-12-10T09:00:00.000Z',
    isAllDay: false,
    startDate: null,
    endDate: null,
    travelBeforeMinutes: 0,
    travelAfterMinutes: 0,
    occupiesFrom: overrides.startsAt ?? '2026-12-10T08:00:00.000Z',
    occupiesTo: overrides.endsAt ?? '2026-12-10T09:00:00.000Z',
    status: 'PLANNED',
    statusSetAt: null,
    blocksCapacity: false,
    busy: true,
    shipmentId: null,
    assigneeUserId: null,
    assigneeDisplayName: null,
    tagIds: [],
    reminderOffsets: [],
    commentCount: 0,
    needsFollowUp: false,
    missing: [],
    notNeeded: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('eventDates', () => {
  it('ordnet nach Zuercher Ortszeit, nicht nach UTC', () => {
    // 00:30 in Zuerich ist 23:30 UTC am Vortag.
    const nachts = termin({
      id: 'a',
      title: 'Nachts',
      startsAt: '2026-12-10T23:30:00.000Z',
      endsAt: '2026-12-11T00:15:00.000Z',
    })
    expect(eventDates(nachts)).toEqual(['2026-12-11'])
  })

  it('zaehlt die Reisezeit nicht mit', () => {
    // Im Kalender verschoebe eine Stunde Anfahrt die Belegung in den Vortag.
    const frueh = termin({
      id: 'a',
      title: 'Frueh',
      startsAt: '2026-12-10T23:30:00.000Z',
      endsAt: '2026-12-11T00:30:00.000Z',
      travelBeforeMinutes: 60,
    })
    expect(eventDates(frueh)).toEqual(['2026-12-11'])
  })

  it('laesst einen Termin, der um Mitternacht endet, nicht in den Folgetag reichen', () => {
    const abend = termin({
      id: 'a',
      title: 'Abend',
      startsAt: '2026-12-10T19:00:00.000Z',
      endsAt: '2026-12-10T23:00:00.000Z', // 24:00 Ortszeit
    })
    expect(eventDates(abend)).toEqual(['2026-12-10'])
  })

  it('nimmt bei Ganztaegigem die Kalenderdaten, beide inklusiv', () => {
    const ferien = termin({
      id: 'a',
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-12-24',
      endDate: '2026-12-26',
    })
    expect(eventDates(ferien)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26'])
  })
})

describe('groupEventsByDay', () => {
  it('gruppiert nach Tagen, Ganztaegiges oben, dann nach Beginn', () => {
    const days = groupEventsByDay(
      [
        termin({
          id: 'spaet',
          title: 'Spaet',
          startsAt: '2026-12-10T16:00:00.000Z',
          endsAt: '2026-12-10T17:00:00.000Z',
        }),
        termin({ id: 'frueh', title: 'Frueh' }),
        termin({
          id: 'gt',
          title: 'Geburtstag',
          isAllDay: true,
          startDate: '2026-12-10',
          endDate: '2026-12-10',
        }),
        termin({
          id: 'morgen',
          title: 'Morgen',
          startsAt: '2026-12-11T08:00:00.000Z',
          endsAt: '2026-12-11T09:00:00.000Z',
        }),
      ],
      '2026-12-10',
      '2026-12-31',
    )

    expect(days.map((day) => day.date)).toEqual(['2026-12-10', '2026-12-11'])
    expect(days[0]!.entries.map((entry) => entry.event.id)).toEqual(['gt', 'frueh', 'spaet'])
    expect(days[0]!.entries.every((entry) => entry.part === 'ganz')).toBe(true)
  })

  it('zeigt einen mehrtaegigen Termin an jedem Tag, mit Beginn, Mitte und Ende', () => {
    const reise = termin({
      id: 'reise',
      title: 'Reise',
      startsAt: '2026-12-10T17:00:00.000Z', // 18:00
      endsAt: '2026-12-12T09:00:00.000Z', // 10:00
    })
    const days = groupEventsByDay([reise], '2026-12-01', '2026-12-31')
    expect(days.map((day) => [day.date, day.entries[0]!.part, day.entries[0]!.dayIndex])).toEqual([
      ['2026-12-10', 'beginn', 1],
      ['2026-12-11', 'mitte', 2],
      ['2026-12-12', 'ende', 3],
    ])
    expect(days[0]!.entries[0]!.dayCount).toBe(3)
    // Eindeutige Schluessel je Tag, obwohl es derselbe Termin ist.
    expect(new Set(days.map((day) => day.entries[0]!.key)).size).toBe(3)
  })

  it('stellt das Ende eines Termins vom Vortag vor die Termine des Tages', () => {
    const nacht = termin({
      id: 'nacht',
      title: 'Nachtschicht',
      startsAt: '2026-12-10T21:00:00.000Z',
      endsAt: '2026-12-11T06:00:00.000Z', // 07:00
    })
    const morgen = termin({
      id: 'morgen',
      title: 'Arzt',
      startsAt: '2026-12-11T06:30:00.000Z',
      endsAt: '2026-12-11T07:00:00.000Z',
    })
    const day = groupEventsByDay([morgen, nacht], '2026-12-11', '2026-12-11')[0]!
    expect(day.entries.map((entry) => [entry.event.id, entry.part])).toEqual([
      ['nacht', 'ende'],
      ['morgen', 'ganz'],
    ])
  })

  it('schneidet auf den Zeitraum zu und zaehlt einen Termin aus zwei Fenstern nur einmal', () => {
    const ferien = termin({
      id: 'ferien',
      title: 'Ferien',
      isAllDay: true,
      startDate: '2026-12-08',
      endDate: '2026-12-12',
    })
    // Zwei aneinandergrenzende Fenster liefern denselben Termin.
    const days = groupEventsByDay([ferien, ferien], '2026-12-10', '2026-12-11')
    expect(days.map((day) => day.date)).toEqual(['2026-12-10', '2026-12-11'])
    expect(days.every((day) => day.entries.length === 1)).toBe(true)
    expect(days[0]!.entries[0]!.dayIndex).toBe(3)
  })

  it('haelt Serieninstanzen auseinander — jede hat ihren eigenen Schluessel', () => {
    const erste = termin({
      id: 'serie@2026-12-10T08:00:00.000Z',
      title: 'Training',
      seriesId: 'serie',
    })
    const zweite = termin({
      id: 'serie@2026-12-17T08:00:00.000Z',
      title: 'Training',
      seriesId: 'serie',
      startsAt: '2026-12-17T08:00:00.000Z',
      endsAt: '2026-12-17T09:00:00.000Z',
    })
    const days = groupEventsByDay([erste, zweite], '2026-12-10', '2026-12-31')
    expect(days.map((day) => day.date)).toEqual(['2026-12-10', '2026-12-17'])
  })

  it('liefert ohne Termine keine Tage', () => {
    expect(groupEventsByDay([], '2026-12-10', '2026-12-31')).toEqual([])
  })
})

describe('eventListWindows', () => {
  it('teilt ab heute in Abschnitte zu vier Wochen, lueckenlos', () => {
    expect(eventListWindows('2026-12-10', 0, 2)).toEqual([
      { from: '2026-12-10', to: '2027-01-06' },
      { from: '2027-01-07', to: '2027-02-03' },
    ])
  })

  it('haengt Vergangenes vorne an, ohne die Grenzen der Zukunft zu verschieben', () => {
    const windows = eventListWindows('2026-12-10', 1, 1)
    expect(windows).toEqual([
      { from: '2026-11-12', to: '2026-12-09' },
      { from: '2026-12-10', to: '2027-01-06' },
    ])
  })

  it('bleibt ueber die Zeitumstellung tagesgenau', () => {
    // 29.03.2026: Sommerzeit beginnt; ein Tag hat 23 Stunden.
    expect(eventListWindows('2026-03-20', 0, 1)).toEqual([{ from: '2026-03-20', to: '2026-04-16' }])
  })
})

describe('Termine um Mitternacht', () => {
  it('zeigt einen Termin ohne Dauer um 00:00 an seinem Tag', () => {
    // 00:00 in Zuerich am 12.12. ist 23:00 UTC am 11.12.
    const erinnerung = termin({
      id: 'm',
      title: 'Erinnerung',
      startsAt: '2026-12-11T23:00:00.000Z',
      endsAt: '2026-12-11T23:00:00.000Z',
    })
    expect(eventDates(erinnerung)).toEqual(['2026-12-12'])
    expect(groupEventsByDay([erinnerung], '2026-12-10', '2026-12-20')).toHaveLength(1)
    expect(endsAtMidnight(erinnerung)).toBe(false)
  })

  it('erkennt ein Ende um Mitternacht als Ende des Vortags', () => {
    // 22:00–00:00 Zuercher Zeit am 10.12.
    const abend = termin({
      id: 'n',
      title: 'Abend',
      startsAt: '2026-12-10T21:00:00.000Z',
      endsAt: '2026-12-10T23:00:00.000Z',
    })
    expect(eventDates(abend)).toEqual(['2026-12-10'])
    expect(endsAtMidnight(abend)).toBe(true)
    expect(endsAtMidnight(termin({ id: 'o', title: 'Morgen' }))).toBe(false)
  })
})
