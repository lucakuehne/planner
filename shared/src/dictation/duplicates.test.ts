import { describe, expect, it } from 'vitest'
import type { DictationDraft, DictationEventDraft } from '../contracts/dictation.js'
import type { EventDto } from '../contracts/events.js'
import { HEUTE, context, modelEntry, said, saidTime } from './__fixtures__/entwurf.js'
import { MESSREIHE } from './__fixtures__/messreihe.js'
import { buildParsedCards, draftFromModelEntry, initialChecked } from './draft-from-model.js'
import {
  draftDays,
  duplicateKey,
  duplicateLabel,
  eventCandidateDays,
  findDuplicate,
  isRelist,
  markRepeats,
  probeOf,
  trackingKey,
  type DuplicateCandidate,
} from './duplicates.js'

/** Bestehende Einträge aus dem Beispiel «Schon vorhanden» des Entwurfs. */
const ZAHNARZT: DuplicateCandidate = {
  entityKind: 'EVENT',
  entityId: 'event-zahnarzt',
  key: duplicateKey('Zahnarzt'),
  trackingKey: null,
  days: ['2026-12-03'],
  label: 'Termin Zahnarzt, Do 03.12., 14:30',
  createdAt: '2026-11-20T10:00:00.000Z',
}
const STEUERN: DuplicateCandidate = {
  entityKind: 'TASK',
  entityId: 'task-steuern',
  key: duplicateKey('Steuererklärung abschicken'),
  trackingKey: null,
  days: null,
  label: 'Aufgabe Steuererklärung abschicken, bis Fr 04.12.',
  createdAt: '2026-11-21T10:00:00.000Z',
}
const MONITOR: DuplicateCandidate = {
  entityKind: 'SHIPMENT',
  entityId: 'shipment-monitor',
  key: duplicateKey('Galaxus Monitor'),
  trackingKey: trackingKey('99.00.1234.5678'),
  days: null,
  label: 'Sendung Galaxus Monitor',
  createdAt: '2026-11-22T10:00:00.000Z',
}
const MILCH: DuplicateCandidate = {
  entityKind: 'ITEM',
  entityId: 'item-milch',
  key: duplicateKey('Milch'),
  trackingKey: null,
  days: null,
  label: 'Besorgung Milch (auf der Liste)',
  createdAt: '2026-11-23T10:00:00.000Z',
}
const BESTAND = [ZAHNARZT, STEUERN, MONITOR, MILCH]

const dupOf = (draft: DictationDraft) => (draft.kind === 'CHANGE_NOTICE' ? null : draft.duplicate)

function cards(entries: Parameters<typeof buildParsedCards>[0], candidates = BESTAND) {
  let n = 0
  return buildParsedCards(entries, context({ candidates }), () => `karte-${++n}`).cards
}

describe('duplicateKey und trackingKey', () => {
  it('gleicht Gross/Klein, Rand- und Mehrfach-Leerzeichen an', () => {
    expect(duplicateKey('  Milch ')).toBe('milch')
    expect(duplicateKey('MILCH')).toBe(duplicateKey('milch'))
    expect(duplicateKey('Steuererklärung   abschicken')).toBe('steuererklaerung abschicken')
  })

  it('macht aus Satzzeichen Leerzeichen: «Zalando-Paket» = «zalando paket»', () => {
    expect(duplicateKey('Zalando-Paket')).toBe('zalando paket')
    expect(duplicateKey(' zalando paket ')).toBe('zalando paket')
    expect(duplicateKey('Paket (Zalando)!')).toBe('paket zalando')
  })

  it('schreibt Umlaute aus wie foldGerman: «Gemüse» = «Gemuese», «Rüebli» = «RÜEBLI»', () => {
    expect(duplicateKey('Gemüse')).toBe(duplicateKey('Gemuese'))
    expect(duplicateKey('Rüebli')).toBe(duplicateKey('RÜEBLI'))
    expect(duplicateKey('Grüsse')).toBe(duplicateKey('Gruesse'))
  })

  it('macht aus Ähnlichem nichts Gleiches', () => {
    expect(duplicateKey('Steuern erledigen')).not.toBe(duplicateKey('Steuererklärung abschicken'))
    expect(duplicateKey('Zahnarztkontrolle')).not.toBe(duplicateKey('Zahnarzt'))
  })

  it('trackingKey: nur Buchstaben und Ziffern, klein; leer trifft nie', () => {
    expect(trackingKey('99 00 1234 5678')).toBe(trackingKey('99.00.1234.5678'))
    expect(trackingKey('ab-12 CD')).toBe('ab12cd')
    expect(trackingKey('')).toBe('')
    expect(trackingKey(null)).toBe('')
    expect(trackingKey(undefined)).toBe('')
    expect(
      findDuplicate({ kind: 'SHIPMENT', key: '', trackingKey: null, days: [] }, [
        { ...MONITOR, trackingKey: '' },
      ]),
    ).toBeNull()
  })
})

describe('Duplikate beim Aufteilen (Beispiel «Schon vorhanden»)', () => {
  const [zahnarzt, steuern, paket] = cards(MESSREIHE['d14-schon-vorhanden']!)

  it('Termin: gleicher Titel, gleicher Tag, andere Uhrzeit → EXISTING, nicht angehakt', () => {
    expect(dupOf(zahnarzt!.draft)).toEqual({
      source: 'EXISTING',
      entityKind: 'EVENT',
      entityId: 'event-zahnarzt',
      label: 'Termin Zahnarzt, Do 03.12., 14:30',
      match: 'TITLE',
    })
    expect(initialChecked(zahnarzt!.draft)).toBe(false)
  })

  it('Aufgabe: gleicher Titel → EXISTING, nicht angehakt', () => {
    expect(dupOf(steuern!.draft)).toMatchObject({
      source: 'EXISTING',
      entityId: 'task-steuern',
      label: 'Aufgabe Steuererklärung abschicken, bis Fr 04.12.',
    })
    expect(initialChecked(steuern!.draft)).toBe(false)
  })

  it('Sendung: gleiche Nummer, anderer Titel → EXISTING über die Nummer', () => {
    expect(dupOf(paket!.draft)).toEqual({
      source: 'EXISTING',
      entityKind: 'SHIPMENT',
      entityId: 'shipment-monitor',
      label: 'Sendung Galaxus Monitor (gleiche Sendungsnummer)',
      match: 'TRACKING',
    })
  })

  it('Ähnliches nicht: «Zahnarztkontrolle», «Steuern erledigen» bleiben angehakt', () => {
    const similar = cards(MESSREIHE['d15-aehnlich-nicht-gleich']!)
    expect(similar.map((c) => c.draft.kind === 'CHANGE_NOTICE' || c.draft.duplicate)).toEqual([
      null,
      null,
    ])
    expect(similar.every((c) => initialChecked(c.draft))).toBe(true)
  })
})

describe('findDuplicate', () => {
  const eventProbe = (title: string, days: string[]) => ({
    kind: 'EVENT' as const,
    key: duplicateKey(title),
    trackingKey: null,
    days,
  })

  it('Termin an einem anderen Tag ist kein Duplikat', () => {
    expect(findDuplicate(eventProbe('Zahnarzt', ['2026-12-04']), BESTAND)).toBeNull()
  })

  it('ein mehrtägiger Termin trifft jeden seiner Tage', () => {
    const ferien: DuplicateCandidate = {
      ...ZAHNARZT,
      entityId: 'event-ferien',
      key: duplicateKey('Ferien'),
      days: ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'],
    }
    expect(findDuplicate(eventProbe('Ferien', ['2026-12-25']), [ferien])?.entityId).toBe(
      'event-ferien',
    )
    expect(
      findDuplicate(eventProbe('Ferien', ['2026-12-27', '2026-12-28']), [ferien]),
    ).not.toBeNull()
    expect(findDuplicate(eventProbe('Ferien', ['2026-12-28']), [ferien])).toBeNull()
  })

  it('vergleicht nur innerhalb der Art', () => {
    expect(
      findDuplicate(
        { kind: 'TASK', key: duplicateKey('Milch'), trackingKey: null, days: [] },
        BESTAND,
      ),
    ).toBeNull()
  })

  it('Sendung: gleicher Titel ohne Nummer → TITLE', () => {
    const hit = findDuplicate(
      { kind: 'SHIPMENT', key: duplicateKey('Galaxus Monitor'), trackingKey: null, days: [] },
      BESTAND,
    )
    expect(hit).toMatchObject({ match: 'TITLE', label: 'Sendung Galaxus Monitor' })
  })

  it('mehrere Treffer: der jüngste', () => {
    const older = { ...MILCH, entityId: 'alt', createdAt: '2026-10-01T00:00:00.000Z' }
    const newer = { ...MILCH, entityId: 'neu', createdAt: '2026-11-30T00:00:00.000Z' }
    const probe = { kind: 'ITEM' as const, key: 'milch', trackingKey: null, days: [] }
    expect(findDuplicate(probe, [older, newer, MILCH])?.entityId).toBe('neu')
  })
})

describe('Besorgen: offen, besorgt, beides', () => {
  const milch = modelEntry({ kind: 'PURCHASE', title: 'Milch', fragment: 'Milch' })

  it('offen → EXISTING, nicht angehakt', () => {
    const draft = draftFromModelEntry(milch, context({ candidates: [MILCH] }))
    expect(draft.kind === 'ITEM' && draft.duplicate?.source).toBe('EXISTING')
    expect(draft.kind === 'ITEM' && draft.relist).toBe(false)
    expect(initialChecked(draft)).toBe(false)
  })

  it('nur besorgt → relist, angehakt, ohne Marke', () => {
    const draft = draftFromModelEntry(milch, context({ acquiredItemNames: ['milch'] }))
    expect(draft).toMatchObject({ kind: 'ITEM', duplicate: null, relist: true })
    expect(initialChecked(draft)).toBe(true)
  })

  it('offen und besorgt → EXISTING geht vor', () => {
    const draft = draftFromModelEntry(
      milch,
      context({ candidates: [MILCH], acquiredItemNames: ['milch'] }),
    )
    expect(draft).toMatchObject({ kind: 'ITEM', relist: false, duplicate: { source: 'EXISTING' } })
  })

  it('isRelist nach lower(btrim(name))', () => {
    expect(isRelist('  Milch ', ['milch'])).toBe(true)
    expect(isRelist('Milch', [' MILCH '])).toBe(true)
    expect(isRelist('Milch', ['milchpulver'])).toBe(false)
    expect(isRelist('', [''])).toBe(false)
  })

  it('Beispiel «Erkennungsfehler und Bekanntes»: Butter kommt wieder, Milch ist Duplikat', () => {
    const [ruebli, butter, milchCard] = buildParsedCards(
      MESSREIHE['d13-erkennungsfehler']!,
      context({ candidates: [MILCH], acquiredItemNames: ['butter'] }),
      () => crypto.randomUUID(),
    ).cards
    expect(ruebli!.draft).toMatchObject({ duplicate: null, relist: false })
    expect(butter!.draft).toMatchObject({ duplicate: null, relist: true })
    expect(initialChecked(butter!.draft)).toBe(true)
    expect(milchCard!.draft).toMatchObject({
      duplicate: { source: 'EXISTING', label: 'Besorgung Milch (auf der Liste)' },
    })
    expect(initialChecked(milchCard!.draft)).toBe(false)
  })
})

describe('markRepeats (zweimal im selben Diktat)', () => {
  it('«Milch … und Milch»: erste angehakt, zweite IN_DICTATION, nicht angehakt; Laden zählt nicht', () => {
    const [milch, brot, nochmals] = cards(MESSREIHE['d16-zweimal-genannt']!, [])
    expect(milch!.draft.kind === 'ITEM' && milch!.draft.shops).toEqual([
      { kind: 'MATCH', shopId: 'shop-coop' },
    ])
    expect(nochmals!.draft.kind === 'ITEM' && nochmals!.draft.shops).toEqual([])
    expect(milch!.draft.kind !== 'CHANGE_NOTICE' && milch!.draft.duplicate).toBeNull()
    expect(brot!.draft.kind !== 'CHANGE_NOTICE' && brot!.draft.duplicate).toBeNull()
    expect(nochmals!.draft.kind !== 'CHANGE_NOTICE' && nochmals!.draft.duplicate).toEqual({
      source: 'IN_DICTATION',
      firstEntryId: milch!.entryId,
    })
    expect([milch, brot, nochmals].map((c) => initialChecked(c!.draft))).toEqual([
      true,
      true,
      false,
    ])
  })

  it('auch über einen angehängten Abschnitt hinweg', () => {
    const first = cards([modelEntry({ kind: 'PURCHASE', title: 'Milch' })], [])
    let n = 0
    const appended = buildParsedCards(
      [modelEntry({ kind: 'PURCHASE', title: 'milch ' })],
      context(),
      () => `anhang-${++n}`,
    ).cards
    const all = markRepeats([...first, ...appended])
    expect(all[1]!.draft.kind !== 'CHANGE_NOTICE' && all[1]!.draft.duplicate).toEqual({
      source: 'IN_DICTATION',
      firstEntryId: first[0]!.entryId,
    })
  })

  it('zwei Termine gleichen Titels an verschiedenen Tagen sind keine Wiederholung', () => {
    const repeated = cards(
      [
        modelEntry({
          kind: 'EVENT',
          title: 'Training',
          date: said('2026-12-03', 'WEEKDAY', { weekday: 4 }),
          startTime: saidTime('18:00', 'EXACT'),
        }),
        modelEntry({
          kind: 'EVENT',
          title: 'Training',
          date: said('2026-12-10', 'OTHER'),
          startTime: saidTime('18:00', 'EXACT'),
        }),
        modelEntry({
          kind: 'EVENT',
          title: 'Training',
          date: said('2026-12-03', 'WEEKDAY', { weekday: 4 }),
          startTime: saidTime('20:00', 'EXACT'),
        }),
      ],
      [],
    )
    const dup = (d: DictationDraft) => (d.kind === 'CHANGE_NOTICE' ? null : d.duplicate)
    expect(dup(repeated[1]!.draft)).toBeNull()
    expect(dup(repeated[2]!.draft)).toEqual({
      source: 'IN_DICTATION',
      firstEntryId: repeated[0]!.entryId,
    })
  })

  it('Sendungen: gleiche Nummer oder gleicher Titel', () => {
    const repeated = cards(
      [
        modelEntry({
          kind: 'SHIPMENT',
          title: 'Paket',
          shipmentType: 'EXPECTED',
          tracking: '12 34',
        }),
        modelEntry({
          kind: 'SHIPMENT',
          title: 'Schuhe',
          shipmentType: 'EXPECTED',
          tracking: '1234',
        }),
        modelEntry({ kind: 'SHIPMENT', title: 'paket', shipmentType: 'EXPECTED' }),
      ],
      [],
    )
    for (const card of repeated.slice(1)) {
      expect(card.draft.kind !== 'CHANGE_NOTICE' && card.draft.duplicate).toEqual({
        source: 'IN_DICTATION',
        firstEntryId: repeated[0]!.entryId,
      })
    }
  })

  it('EXISTING bleibt stehen; eine nicht mehr zutreffende IN_DICTATION-Marke fällt weg', () => {
    const [milch, brot, nochmals] = cards(MESSREIHE['d16-zweimal-genannt']!, [MILCH])
    // Beide Milch-Karten treffen die offene Milch auf der Liste.
    expect(milch!.draft.kind !== 'CHANGE_NOTICE' && milch!.draft.duplicate?.source).toBe('EXISTING')
    expect(nochmals!.draft.kind !== 'CHANGE_NOTICE' && nochmals!.draft.duplicate?.source).toBe(
      'EXISTING',
    )
    // Wird die zweite Milch umbenannt, fällt ihre Wiederholungsmarke weg.
    const [, , renamed] = cards(MESSREIHE['d16-zweimal-genannt']!, [])
    const edited = { ...renamed!, draft: { ...renamed!.draft, title: 'Hafermilch' } }
    const after = markRepeats([milch!, brot!, edited])
    expect(after[2]!.draft.kind !== 'CHANGE_NOTICE' && after[2]!.draft.duplicate).toBeNull()
  })

  it('übergeht Hinweiskarten und Karten ohne Art', () => {
    const mixed = cards(
      [
        modelEntry({ kind: 'CHANGE', title: 'Milch' }),
        modelEntry({ kind: 'UNKNOWN', title: 'Milch' }),
        modelEntry({ kind: 'PURCHASE', title: 'Milch' }),
      ],
      [],
    )
    expect(mixed[2]!.draft.kind !== 'CHANGE_NOTICE' && mixed[2]!.draft.duplicate).toBeNull()
    expect(mixed[1]!.draft.kind !== 'CHANGE_NOTICE' && mixed[1]!.draft.duplicate).toBeNull()
  })
})

describe('probeOf und draftDays', () => {
  const event = (extra: Partial<DictationEventDraft>): DictationEventDraft => ({
    kind: 'EVENT',
    title: 'Ferien',
    fragment: '',
    flags: [],
    hints: [],
    duplicate: null,
    allDay: true,
    date: '2026-12-23',
    endDate: null,
    startTime: null,
    endTime: null,
    location: null,
    placeId: null,
    description: null,
    busy: true,
    tagIds: [],
    ...extra,
  })

  it('draftDays: date bis endDate, höchstens 62 Tage', () => {
    expect(draftDays(event({}))).toEqual(['2026-12-23'])
    expect(draftDays(event({ endDate: '2026-12-25' }))).toEqual([
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ])
    expect(draftDays(event({ endDate: '2027-06-01' }))).toHaveLength(62)
    expect(draftDays(event({ date: null }))).toEqual([])
  })

  it('probeOf: null ohne Art, bei Hinweisen, leerem Titel und Termin ohne Tag', () => {
    expect(probeOf(event({ date: null }))).toBeNull()
    expect(probeOf(event({ title: ' - ' }))).toBeNull()
    expect(probeOf({ kind: 'CHANGE_NOTICE', title: 'Milch', fragment: '' })).toBeNull()
    expect(
      probeOf({
        kind: 'UNTYPED',
        title: 'Milch',
        fragment: '',
        flags: [],
        hints: [],
        duplicate: null,
      }),
    ).toBeNull()
    expect(probeOf(event({ endDate: '2026-12-24' }))).toEqual({
      kind: 'EVENT',
      key: 'ferien',
      trackingKey: null,
      days: ['2026-12-23', '2026-12-24'],
    })
  })

  it('probeOf: eine Sendung ohne Titel prüft noch über die Nummer', () => {
    const draft = draftFromModelEntry(
      modelEntry({ kind: 'SHIPMENT', shipmentType: 'EXPECTED', tracking: '99 00 1234 5678' }),
      context(),
    )
    expect(probeOf(draft)).toEqual({
      kind: 'SHIPMENT',
      key: '',
      trackingKey: '990012345678',
      days: [],
    })
  })
})

describe('eventCandidateDays', () => {
  const base: Pick<
    EventDto,
    'isAllDay' | 'startDate' | 'endDate' | 'startsAt' | 'endsAt' | 'status'
  > = {
    isAllDay: false,
    startDate: null,
    endDate: null,
    startsAt: '2026-12-03T13:30:00.000Z',
    endsAt: '2026-12-03T14:30:00.000Z',
    status: 'PLANNED',
  }

  it('Zürcher Tag, nicht UTC', () => {
    expect(eventCandidateDays(base)).toEqual(['2026-12-03'])
    // 23:30 Zürich am 03.12.
    expect(
      eventCandidateDays({
        ...base,
        startsAt: '2026-12-03T22:30:00.000Z',
        endsAt: '2026-12-03T22:50:00.000Z',
      }),
    ).toEqual(['2026-12-03'])
    // 00:30 Zürich am 04.12. liegt in UTC noch am 03.12.
    expect(
      eventCandidateDays({
        ...base,
        startsAt: '2026-12-03T23:30:00.000Z',
        endsAt: '2026-12-04T00:30:00.000Z',
      }),
    ).toEqual(['2026-12-04'])
  })

  it('über Mitternacht beide Tage, Dauer 0 der Starttag, ganztägig jeder Tag', () => {
    expect(
      eventCandidateDays({
        ...base,
        startsAt: '2026-12-05T21:00:00.000Z',
        endsAt: '2026-12-06T00:00:00.000Z',
      }),
    ).toEqual(['2026-12-05', '2026-12-06'])
    expect(
      eventCandidateDays({
        ...base,
        startsAt: '2026-12-02T23:00:00.000Z',
        endsAt: '2026-12-02T23:00:00.000Z',
      }),
    ).toEqual(['2026-12-03'])
    expect(
      eventCandidateDays({
        ...base,
        isAllDay: true,
        startDate: '2026-12-23',
        endDate: '2026-12-25',
        startsAt: '2026-12-22T23:00:00.000Z',
        endsAt: '2026-12-25T23:00:00.000Z',
      }),
    ).toEqual(['2026-12-23', '2026-12-24', '2026-12-25'])
  })
})

describe('duplicateLabel', () => {
  it('für alle vier Arten', () => {
    expect(
      duplicateLabel(
        { entityKind: 'TASK', title: 'Steuererklärung abschicken', dueDay: '2026-12-04' },
        HEUTE,
      ),
    ).toBe('Aufgabe Steuererklärung abschicken, bis Fr 04.12.')
    expect(
      duplicateLabel({ entityKind: 'TASK', title: 'Coiffeur anrufen', dueDay: null }, HEUTE),
    ).toBe('Aufgabe Coiffeur anrufen')
    expect(
      duplicateLabel(
        {
          entityKind: 'EVENT',
          title: 'Zahnarzt',
          isAllDay: false,
          startDay: '2026-12-03',
          endDay: '2026-12-03',
          startTime: '14:30',
        },
        HEUTE,
      ),
    ).toBe('Termin Zahnarzt, Do 03.12., 14:30')
    expect(
      duplicateLabel(
        {
          entityKind: 'EVENT',
          title: 'Ferien',
          isAllDay: true,
          startDay: '2026-12-23',
          endDay: '2026-12-27',
          startTime: null,
        },
        HEUTE,
      ),
    ).toBe('Termin Ferien, Mi 23.12. bis So 27.12.')
    expect(duplicateLabel({ entityKind: 'ITEM', title: 'Milch' }, HEUTE)).toBe(
      'Besorgung Milch (auf der Liste)',
    )
    expect(duplicateLabel({ entityKind: 'SHIPMENT', title: 'Galaxus Monitor' }, HEUTE)).toBe(
      'Sendung Galaxus Monitor',
    )
  })

  it('mit Jahr bei einem anderen Jahr', () => {
    expect(
      duplicateLabel({ entityKind: 'TASK', title: 'GA verlängern', dueDay: '2027-01-15' }, HEUTE),
    ).toBe('Aufgabe GA verlängern, bis Fr 15.01.2027')
  })

  it('höchstens 300 Zeichen', () => {
    const label = duplicateLabel({ entityKind: 'ITEM', title: 'x'.repeat(400) }, HEUTE)
    expect(label.length).toBeLessThanOrEqual(300)
  })
})
