import { describe, expect, it } from 'vitest'
import {
  dictationParsedCardSchema,
  storedDictationDraftSchema,
  type DictationEventDraft,
  type DictationItemDraft,
  type DictationTargetSnapshot,
  type DictationTaskDraft,
} from '../contracts/dictation.js'
import { HEUTE, SHOPS, context, modelEntry } from './__fixtures__/entwurf.js'
import {
  EMPTY_CHANGE_VALUES,
  applyChange,
  changeDraftFromModel,
  changeSummary,
  changeToRequest,
  revertRequest,
} from './change.js'
import { exactPlace, placeRefs, placeText, shopRef } from './collector.js'
import { convertDraft } from './convert.js'
import { draftFromModelEntry } from './draft-from-model.js'
import { storedModelEntrySchema } from './model-entry.js'
import { applyDraftEdit, recheckDraft, validateDraft } from './recheck.js'
import { draftToCreateRequest } from './requests.js'
import { taskSnapshot } from './target-snapshot.js'

/**
 * Orte im Diktat (Paket D1, `docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 10.2): mögliche Orte bei Aufgaben, der Ort eines Termins aus der Liste,
 * Online-Orte, Orte ändern und Altbestand.
 */

const PLACES = [
  ...SHOPS,
  { id: 'shop-uster', name: 'Waschanlage Uster' },
  { id: 'shop-wetzikon', name: 'Waschanlage Wetzikon' },
  { id: 'shop-praxis', name: 'Praxis Meier' },
]
const ctx = context({ shops: PLACES })
const codes = (flags: Array<{ field: string; code: string }>) =>
  flags.map((f) => `${f.field} ${f.code}`)

describe('Ortsnamen aus dem Diktat', () => {
  it('«(online)» markiert einen neuen Online-Ort; ein bekannter Ort bleibt, wie er ist', () => {
    expect(placeText('Brack (online)')).toEqual({ name: 'Brack', online: true })
    expect(placeText(' Coop ')).toEqual({ name: 'Coop', online: false })
    expect(shopRef('brack (Online)', PLACES)).toEqual({
      kind: 'NEW',
      newShop: 'Brack',
      online: true,
    })
    expect(shopRef('Galaxus (online)', PLACES)).toEqual({ kind: 'MATCH', shopId: 'shop-galaxus' })
  })

  it('mehrere Orte ohne Doppel, höchstens 20', () => {
    expect(placeRefs(['Waschanlage Uster', 'waschanlage uster', 'Neu', 'neu'], PLACES)).toEqual([
      { kind: 'MATCH', shopId: 'shop-uster' },
      { kind: 'NEW', newShop: 'Neu' },
    ])
    expect(
      placeRefs(
        Array.from({ length: 30 }, (_, i) => `Ort ${i}`),
        PLACES,
      ),
    ).toHaveLength(20)
  })

  it('ein Termin verknüpft nur bei genauem Namen, nicht über einen Anfang', () => {
    expect(exactPlace(' praxis  meier ', PLACES)?.id).toBe('shop-praxis')
    expect(exactPlace('Praxis', PLACES)).toBeNull()
    expect(exactPlace(null, PLACES)).toBeNull()
  })
})

describe('Neue Einträge', () => {
  it('Aufgabe: mögliche Orte, keine Zeile «Ort:» in der Beschreibung', () => {
    const draft = draftFromModelEntry(
      modelEntry({
        kind: 'TASK',
        title: 'Auto waschen',
        places: ['Waschanlage Uster', 'Waschanlage Hinwil'],
      }),
      ctx,
    ) as DictationTaskDraft
    expect(draft.places).toEqual([
      { kind: 'MATCH', shopId: 'shop-uster' },
      { kind: 'NEW', newShop: 'Waschanlage Hinwil' },
    ])
    expect(draft.description).toBeNull()
    expect(draft.flags).toEqual([])
  })

  it('Aufgabe mit Ort in location: bekannter Ort wird möglicher Ort, sonst Zeile wie bisher', () => {
    const known = draftFromModelEntry(
      modelEntry({ kind: 'TASK', title: 'Rezept holen', location: 'Praxis Meier' }),
      ctx,
    ) as DictationTaskDraft
    expect(known.places).toEqual([{ kind: 'MATCH', shopId: 'shop-praxis' }])
    expect(known.description).toBeNull()
    const free = draftFromModelEntry(
      modelEntry({ kind: 'TASK', title: 'Velo holen', location: 'bei Anna' }),
      ctx,
    ) as DictationTaskDraft
    expect(free.places).toEqual([])
    expect(free.description).toBe('Ort: bei Anna')
  })

  it('mehr als 10 Orte an einer Aufgabe: rot', () => {
    const draft = draftFromModelEntry(
      modelEntry({
        kind: 'TASK',
        title: 'Viele Orte',
        places: Array.from({ length: 11 }, (_, i) => `Ort ${i}`),
      }),
      ctx,
    ) as DictationTaskDraft
    expect(codes(draft.flags)).toContain('places PLACES_TOO_MANY')
  })

  it('Termin: genauer Name → placeId und Schreibweise der Liste; sonst freier Ort', () => {
    const linked = draftFromModelEntry(
      modelEntry({ kind: 'EVENT', title: 'Kontrolle', location: 'praxis meier' }),
      ctx,
    ) as DictationEventDraft
    expect(linked).toMatchObject({ location: 'Praxis Meier', placeId: 'shop-praxis' })
    const free = draftFromModelEntry(
      modelEntry({ kind: 'EVENT', title: 'Znacht', location: 'bei Anna' }),
      ctx,
    ) as DictationEventDraft
    expect(free).toMatchObject({ location: 'bei Anna', placeId: null })
    const onlyPlaces = draftFromModelEntry(
      modelEntry({ kind: 'EVENT', title: 'Kontrolle', places: ['Praxis Meier'] }),
      ctx,
    ) as DictationEventDraft
    expect(onlyPlaces).toMatchObject({ location: 'Praxis Meier', placeId: 'shop-praxis' })
  })

  it('Besorgung: mehrere Orte, der erste ist der Hauptort; neuer Online-Ort', () => {
    const draft = draftFromModelEntry(
      modelEntry({ kind: 'PURCHASE', title: 'Tinte', places: ['Brack (online)', 'Coop'] }),
      ctx,
    ) as DictationItemDraft
    expect(draft.shops).toEqual([
      { kind: 'NEW', newShop: 'Brack', online: true },
      { kind: 'MATCH', shopId: 'shop-coop' },
    ])
  })

  it('Requests: Aufgabe mit Orten (nie Gang), Termin mit placeId, Online-Ort neu', () => {
    const task = draftFromModelEntry(
      modelEntry({
        kind: 'TASK',
        title: 'Auto waschen',
        places: ['Waschanlage Uster', 'Brack (online)'],
      }),
      ctx,
    )
    const request = draftToCreateRequest(task as DictationTaskDraft, { dictatedAt: new Date() })
    expect(request).toMatchObject({
      ok: true,
      value: {
        kind: 'TASK',
        request: { places: [{ shopId: 'shop-uster' }, { newShop: 'Brack', online: true }] },
      },
    })
    expect(request.ok && 'shopId' in request.value.request).toBe(false)
    const event = draftFromModelEntry(
      modelEntry({
        kind: 'EVENT',
        title: 'Kontrolle',
        location: 'Praxis Meier',
        date: { value: '2026-12-07', basis: 'WEEKDAY', weekday: 1, offset: 0 },
        startTime: { value: '10:00', basis: 'EXACT' },
        endTime: { value: '11:00', basis: 'EXACT' },
      }),
      ctx,
    )
    const eventRequest = draftToCreateRequest(event as DictationEventDraft, {
      dictatedAt: new Date(),
    })
    expect(eventRequest).toMatchObject({
      ok: true,
      value: { request: { location: 'Praxis Meier', placeId: 'shop-praxis' } },
    })
  })
})

describe('Neuprüfen und Bearbeiten', () => {
  const task = () =>
    draftFromModelEntry(
      modelEntry({ kind: 'TASK', title: 'Auto waschen' }),
      ctx,
    ) as DictationTaskDraft
  const recheckCtx = { today: HEUTE, shops: PLACES, tagIds: [], duplicateCheck: null }

  it('Aufgabe: neuer Ort, den es inzwischen gibt, wird MATCH; gelöschter wird rot', () => {
    const draft = { ...task(), places: [{ kind: 'NEW' as const, newShop: 'waschanlage uster' }] }
    const next = recheckDraft(draft, recheckCtx) as DictationTaskDraft
    expect(next.places).toEqual([{ kind: 'MATCH', shopId: 'shop-uster' }])
    const gone = { ...task(), places: [{ kind: 'MATCH' as const, shopId: 'shop-weg' }] }
    expect(codes((validateDraft(gone, PLACES) as DictationTaskDraft).flags)).toEqual([
      'places SHOP_DELETED',
    ])
  })

  it('Termin: gelöschter Ort wird gelöst, genau getippter verknüpft', () => {
    const base = draftFromModelEntry(
      modelEntry({ kind: 'EVENT', title: 'Kontrolle', location: 'Praxis Meier' }),
      ctx,
    ) as DictationEventDraft
    const unlinked = recheckDraft(base, {
      ...recheckCtx,
      shops: PLACES.filter((p) => p.id !== 'shop-praxis'),
    }) as DictationEventDraft
    expect(unlinked).toMatchObject({ location: 'Praxis Meier', placeId: null })
    const edited = applyDraftEdit(base, { location: 'bei Anna' }, { today: HEUTE, shops: PLACES })
    expect(edited).toMatchObject({ location: 'bei Anna', placeId: null })
    const back = applyDraftEdit(
      edited,
      { location: 'praxis meier' },
      { today: HEUTE, shops: PLACES },
    )
    expect(back.placeId).toBe('shop-praxis')
  })
})

describe('Art wechseln', () => {
  it('Aufgabe → Termin: erster Ort wird der Ort, weitere eine Zeile; zurück zur Besorgung als Orte', () => {
    const draft = draftFromModelEntry(
      modelEntry({
        kind: 'TASK',
        title: 'Auto waschen',
        places: ['Waschanlage Uster', 'Waschanlage Wetzikon'],
      }),
      ctx,
    )
    const original = { modelEntry: modelEntry({ kind: 'TASK', title: 'Auto waschen' }) }
    const event = convertDraft(draft, 'EVENT', original, ctx) as DictationEventDraft
    expect(event).toMatchObject({
      location: 'Waschanlage Uster',
      placeId: 'shop-uster',
      description: 'Weiterer Ort: Waschanlage Wetzikon',
    })
    const item = convertDraft(draft, 'ITEM', original, ctx) as DictationItemDraft
    expect(item.shops).toEqual([
      { kind: 'MATCH', shopId: 'shop-uster' },
      { kind: 'MATCH', shopId: 'shop-wetzikon' },
    ])
  })
})

describe('Ändern', () => {
  const autowaschen = taskSnapshot({
    title: 'Auto waschen',
    earliestStartAt: null,
    latestEndAt: null,
    estimatedMinutes: null,
    statusCategory: 'OPEN',
    places: [
      { shopId: 'shop-wetzikon', name: 'Waschanlage Wetzikon' },
      { shopId: 'shop-uster', name: 'Waschanlage Uster' },
    ],
  })
  const ch = (patch: Partial<typeof EMPTY_CHANGE_VALUES>) => ({ ...EMPTY_CHANGE_VALUES, ...patch })

  it('Schnappschuss: Orte nach Name, kein Gang', () => {
    expect(autowaschen.places.map((p) => p.name)).toEqual([
      'Waschanlage Uster',
      'Waschanlage Wetzikon',
    ])
    expect(autowaschen.errand).toBe(false)
  })

  it('aus dem Modell: Orte, wegfallende Orte, Ort eines Termins mit Verknüpfung', () => {
    const draft = changeDraftFromModel(
      modelEntry({
        kind: 'CHANGE',
        changeOp: 'UPDATE',
        targetTitle: 'Auto waschen',
        targetPlace: 'Uster (online)',
        places: ['Waschanlage Hinwil'],
        removePlaces: ['Uster'],
        location: 'Praxis Meier',
      }),
      { today: HEUTE, shops: PLACES },
      'erfunden',
    )
    expect(draft.query.shop).toBe('Uster')
    expect(draft.changes).toMatchObject({
      shops: [{ kind: 'NEW', newShop: 'Waschanlage Hinwil' }],
      removePlaces: [{ kind: 'NEW', newShop: 'Uster' }],
      location: 'Praxis Meier',
      placeId: 'shop-praxis',
    })
  })

  it('Aufgabe: hinzufügen und entfernen (auch über einen Teil des Namens), Zeile «Orte»', () => {
    const changes = ch({
      shops: [{ kind: 'NEW', newShop: 'Waschanlage Hinwil', online: false }],
      removePlaces: [{ kind: 'NEW', newShop: 'Uster' }],
    })
    const applied = applyChange(autowaschen, 'UPDATE', changes, { shops: PLACES })
    expect(applied.touched).toEqual(['places'])
    expect(applied.after).toMatchObject({
      places: [
        { shopId: '', name: 'Waschanlage Hinwil' },
        { shopId: 'shop-wetzikon', name: 'Waschanlage Wetzikon' },
      ],
    })
    expect(changeSummary(autowaschen, 'UPDATE', applied, HEUTE)).toEqual([
      {
        label: 'Orte',
        from: 'Waschanlage Uster, Waschanlage Wetzikon',
        to: 'Waschanlage Hinwil (neuer Ort), Waschanlage Wetzikon',
      },
    ])
    const request = changeToRequest(autowaschen, 'UPDATE', changes, { shops: PLACES })
    expect(request.ok && request.action).toMatchObject({
      kind: 'TASK',
      update: { places: [{ newShop: 'Waschanlage Hinwil' }, { shopId: 'shop-wetzikon' }] },
    })
    expect(revertRequest(autowaschen, ['places'])).toMatchObject({
      update: { places: [{ shopId: 'shop-uster' }, { shopId: 'shop-wetzikon' }] },
    })
  })

  it('Aufgabe: schon vorhandener Ort ändert nichts; Gang und mehr als 10 Orte sind rot', () => {
    const same = applyChange(
      autowaschen,
      'UPDATE',
      ch({ shops: [{ kind: 'MATCH', shopId: 'shop-uster' }] }),
      { shops: PLACES },
    )
    expect(codes(same.flags)).toEqual(['card CHANGE_EMPTY'])
    const errand = { ...autowaschen, places: [], errand: true }
    const onErrand = applyChange(
      errand,
      'UPDATE',
      ch({ shops: [{ kind: 'MATCH', shopId: 'shop-coop' }] }),
      { shops: PLACES },
    )
    expect(codes(onErrand.flags)).toContain('places PLACES_ERRAND')
    const many = applyChange(
      autowaschen,
      'UPDATE',
      ch({
        shops: Array.from({ length: 9 }, (_, i) => ({ kind: 'NEW' as const, newShop: `Ort ${i}` })),
      }),
      { shops: PLACES },
    )
    expect(codes(many.flags)).toContain('places PLACES_TOO_MANY')
  })

  it('Termin: Ort aus der Liste bzw. frei; ohne location gilt der erste genannte Ort', () => {
    const before: DictationTargetSnapshot = {
      kind: 'EVENT',
      title: 'Elterngespräch',
      allDay: false,
      date: '2026-12-08',
      endDate: null,
      startTime: '17:00',
      endTime: '17:30',
      location: 'Lehrerzimmer',
      placeId: 'shop-lehrer',
      status: 'PLANNED',
      seriesId: null,
      deliveryWindow: false,
    }
    const linked = applyChange(
      before,
      'UPDATE',
      ch({ location: 'Praxis Meier', placeId: 'shop-praxis' }),
      { shops: PLACES },
    )
    expect(linked.after).toMatchObject({ location: 'Praxis Meier', placeId: 'shop-praxis' })
    expect(linked.touched).toEqual(['location'])
    const request = changeToRequest(before, 'UPDATE', ch({ location: 'bei Anna', placeId: null }))
    expect(request.ok && request.action).toMatchObject({
      update: { location: 'bei Anna', placeId: null },
    })
    const viaPlaces = applyChange(
      before,
      'UPDATE',
      ch({ shops: [{ kind: 'MATCH', shopId: 'shop-praxis' }] }),
      { shops: PLACES },
    )
    expect(viaPlaces.after).toMatchObject({ location: 'Praxis Meier', placeId: 'shop-praxis' })
    expect(revertRequest(before, ['location'])).toMatchObject({
      update: { location: 'Lehrerzimmer', placeId: 'shop-lehrer' },
    })
    // Ältere Rückgängig-Angaben ohne placeId: nur der Text.
    const { placeId: _omit, ...old } = before
    void _omit
    const oldRevert = revertRequest(old as DictationTargetSnapshot, ['location'])
    expect(oldRevert).toMatchObject({ update: { location: 'Lehrerzimmer' } })
    expect(oldRevert.op === 'UPDATE' && 'placeId' in oldRevert.update).toBe(false)
  })

  it('Besorgung: wegfallender Ort fällt weg, Reihenfolge bleibt', () => {
    const before: DictationTargetSnapshot = {
      kind: 'ITEM',
      title: 'Velopumpe',
      quantity: null,
      neededBy: null,
      shops: [
        { shopId: 'shop-coop-city', name: 'Coop City' },
        { shopId: 'shop-migros', name: 'Migros' },
      ],
      acquired: false,
    }
    const applied = applyChange(
      before,
      'UPDATE',
      ch({ removePlaces: [{ kind: 'MATCH', shopId: 'shop-coop-city' }] }),
      { shops: PLACES },
    )
    expect(applied.after).toMatchObject({ shops: [{ shopId: 'shop-migros', name: 'Migros' }] })
  })
})

describe('Altbestand', () => {
  it('gespeicherter Modelleintrag mit shop/targetShop wird places/targetPlace', () => {
    const {
      places: _p,
      targetPlace: _t,
      removePlaces: _r,
      ...rest
    } = modelEntry({
      kind: 'PURCHASE',
      title: 'Brot',
    })
    void [_p, _t, _r]
    const parsed = storedModelEntrySchema.parse({
      ...rest,
      shop: 'Coop',
      targetShop: 'Migros',
      unsure: ['shop'],
    })
    expect(parsed).toMatchObject({
      places: ['Coop'],
      targetPlace: 'Migros',
      removePlaces: [],
      unsure: ['places'],
    })
    const empty = storedModelEntrySchema.parse({ ...rest, shop: '', targetShop: '' })
    expect(empty.places).toEqual([])
  })

  it('gespeicherte Karten ohne places, placeId und Schnappschuss-Orte bleiben lesbar', () => {
    const task = storedDictationDraftSchema.parse({
      kind: 'TASK',
      title: 'Alt',
      fragment: '',
      flags: [],
      hints: [],
      duplicate: null,
      description: null,
      fromDate: null,
      dueDate: null,
      estimatedMinutes: null,
      tagIds: [],
    })
    expect(task).toMatchObject({ kind: 'TASK', places: [] })
    const card = dictationParsedCardSchema.parse({
      entryId: '00000000-0000-4000-8000-000000000001',
      draft: {
        kind: 'CHANGE',
        title: 'Physio',
        fragment: '',
        flags: [],
        hints: [],
        duplicate: null,
        op: 'UPDATE',
        targetKind: 'TASK',
        query: { title: 'Physio', day: null, dayFlexible: false, time: null, shop: null },
        candidates: [
          {
            entityKind: 'TASK',
            entityId: 'task-1',
            label: 'Aufgabe Physio',
            score: 1,
            before: {
              kind: 'TASK',
              title: 'Physio',
              fromDate: null,
              dueDate: null,
              estimatedMinutes: null,
              statusCategory: 'OPEN',
            },
          },
        ],
        targetState: 'FOUND',
        targetId: 'task-1',
        changes: { ...EMPTY_CHANGE_VALUES, placeId: undefined, removePlaces: undefined },
      },
      modelEntry: { ...modelEntry({ kind: 'CHANGE' }), places: undefined, shop: '' },
    })
    expect(card.draft).toMatchObject({
      changes: { placeId: null, removePlaces: null },
      candidates: [{ before: { places: [], errand: false } }],
    })
  })
})
