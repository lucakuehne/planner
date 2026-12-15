import { describe, expect, it } from 'vitest'
import {
  createAutomationRuleSchema,
  describeRule,
  eventPrefillSchema,
  eventPrefillToForm,
  previewScopeNote,
} from './automation.js'
import { createTemplateSchema } from './templates.js'
import { realtimeEventSchema } from './realtime.js'

/**
 * Die Verträge der Automatisierung.
 *
 * `eventPrefillToForm` ist die eine Stelle, an der ein Termin-Vorschlag zum
 * Dialogformular wird — dort entscheidet sich, ob das Leitbeispiel den
 * richtigen Tag und die richtige Uhrzeit zeigt.
 */
const ZONE = 'Europe/Zurich'

describe('eventPrefillToForm', () => {
  // Der Kalenderklick meint „dieser Tag, Uhrzeit offen" — kein Ganztagstermin.
  it('füllt mit `day` allein nur den Tag', () => {
    expect(eventPrefillToForm({ day: '2026-11-04' }, ZONE)).toEqual({ day: '2026-11-04' })
  })

  it('trägt den Ort der Vorlage als Id mit (O3), nicht nur als Text', () => {
    const placeId = '6f1c1d2e-3b4a-4c5d-8e9f-0a1b2c3d4e5f'
    const parsed = eventPrefillSchema.parse({ location: 'Salon Meier', placeId })
    expect(eventPrefillToForm(parsed, ZONE)).toEqual({ location: 'Salon Meier', placeId })
  })

  it('trägt «Kein Ort» der Vorlage mit (V1), sonst nichts', () => {
    const parsed = eventPrefillSchema.parse({ title: 'Telefon', notNeeded: ['PLACE'] })
    expect(eventPrefillToForm(parsed, ZONE)).toEqual({ title: 'Telefon', notNeeded: ['PLACE'] })
    expect(eventPrefillSchema.safeParse({ notNeeded: ['DURATION'] }).success).toBe(false)
    expect(eventPrefillToForm({ notNeeded: [] }, ZONE)).toEqual({})
  })

  it('füllt mit Beginn und Ende den Tag und beide Uhrzeiten', () => {
    const form = eventPrefillToForm(
      {
        title: 'Coiffeur',
        startsAt: '2026-11-04T13:00:00.000Z',
        endsAt: '2026-11-04T14:00:00.000Z',
      },
      ZONE,
    )
    // 13:00Z ist im November 14:00 Ortszeit.
    expect(form).toMatchObject({
      title: 'Coiffeur',
      isAllDay: false,
      day: '2026-11-04',
      startTime: '14:00',
      endTime: '15:00',
    })
  })

  it('füllt den Ganztagsfall über die Kalenderdaten', () => {
    expect(
      eventPrefillToForm({ isAllDay: true, startDate: '2026-12-24', endDate: '2026-12-26' }, ZONE),
    ).toEqual({ isAllDay: true, day: '2026-12-24', endDay: '2026-12-26' })
  })

  // Der Coiffeur-Fall: „in sechs Wochen, Uhrzeit offen" über „Erster Tag".
  it('nimmt „Erster Tag" ohne Ganztag als Tag mit offener Uhrzeit', () => {
    expect(eventPrefillToForm({ startDate: '2026-11-08', durationMinutes: 60 }, ZONE)).toEqual({
      day: '2026-11-08',
      durationMinutes: 60,
    })
  })

  it('rechnet zu einem festen Beginn ohne Ende die Länge der Vorlage, sonst eine Stunde', () => {
    expect(
      eventPrefillToForm({ startsAt: '2026-11-04T13:00:00.000Z', durationMinutes: 90 }, ZONE),
    ).toMatchObject({ startTime: '14:00', endTime: '15:30' })
    expect(eventPrefillToForm({ startsAt: '2026-11-04T13:00:00.000Z' }, ZONE)).toMatchObject({
      startTime: '14:00',
      endTime: '15:00',
    })
  })

  it('nimmt beim Ganztag ohne „Erster Tag" den Tag des Beginns', () => {
    expect(
      eventPrefillToForm({ isAllDay: true, startsAt: '2026-11-04T13:00:00.000Z' }, ZONE),
    ).toEqual({ isAllDay: true, day: '2026-11-04' })
  })

  it('reicht die Zuständigkeit weiter, obwohl der Dialog kein Feld dafür hat', () => {
    expect(eventPrefillToForm({ assigneeUserId: 'u1' }, ZONE)).toEqual({ assigneeUserId: 'u1' })
  })

  it('übernimmt die übrigen Felder', () => {
    expect(
      eventPrefillToForm(
        { location: 'Coiffeur Meier', travelBeforeMinutes: 15, tagIds: ['privat'] },
        ZONE,
      ),
    ).toEqual({ location: 'Coiffeur Meier', travelBeforeMinutes: 15, tagIds: ['privat'] })
  })

  it('weist einen unlesbaren Tag schon im Vertrag ab', () => {
    expect(eventPrefillSchema.safeParse({ day: '4.11.2026' }).success).toBe(false)
  })
})

describe('createAutomationRuleSchema', () => {
  const basis = {
    name: 'Nach dem Coiffeur',
    entityType: 'TASK',
    triggerConfig: { type: 'TASK_COMPLETED' },
    actions: [{ config: { type: 'CREATE_EVENT', templateId: null, fields: {} } }],
  }

  it('nimmt eine globale Regel an', () => {
    expect(createAutomationRuleSchema.safeParse({ ...basis, scope: 'GLOBAL' }).success).toBe(true)
  })

  // Als 400 mit Feldbezug, nicht als 500 aus einem CHECK.
  it('kennt keinen Geltungsbereich „Projekt" mehr', () => {
    const result = createAutomationRuleSchema.safeParse({ ...basis, scope: 'PROJECT' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path).toEqual(['scope'])
  })

  it('verlangt bei einer Verkettung ein Objekt', () => {
    const result = createAutomationRuleSchema.safeParse({ ...basis, scope: 'OBJECT' })
    expect(result.error?.issues[0]?.path).toEqual(['targetEntityId'])
  })

  it('verlangt mindestens eine Aktion', () => {
    expect(
      createAutomationRuleSchema.safeParse({ ...basis, scope: 'GLOBAL', actions: [] }).success,
    ).toBe(false)
  })
})

describe('createTemplateSchema', () => {
  it('nimmt eine Termin-Vorlage mit Dauer an', () => {
    expect(
      createTemplateSchema.safeParse({
        name: 'Coiffeur',
        entityType: 'EVENT',
        payload: {
          title: 'Coiffeur',
          location: 'Meier',
          durationMinutes: 60,
          travelBeforeMinutes: 15,
        },
      }).success,
    ).toBe(true)
  })

  // Eine Vorlage ist ein halb ausgefülltes Formular — feste Zeiten gehören
  // nicht hinein, die setzt, wer den Termin anlegt.
  it('lässt feste Zeiten in einer Termin-Vorlage nicht zu', () => {
    const result = createTemplateSchema.safeParse({
      name: 'Coiffeur',
      entityType: 'EVENT',
      payload: { startsAt: '2026-11-04T13:00:00Z' },
    })
    // `omit` entfernt das Feld; Zod-Objekte sind standardmässig nicht strikt,
    // also verschwindet es beim Parsen statt einen Fehler zu werfen.
    expect(result.success && 'startsAt' in result.data.payload).toBe(false)
  })
})

describe('taskTemplatePayloadSchema', () => {
  // Ein festes Datum wäre beim zweiten Gebrauch falsch, ein Status gehört zu
  // einem bestimmten Projekt.
  // Die Priorität gibt es nicht mehr: ein altes Gerät, das sie noch schickt,
  // verliert sie still.
  it('lässt Daten, Status und die frühere Priorität aus einer Aufgaben-Vorlage fallen', () => {
    const result = createTemplateSchema.safeParse({
      name: 'Steuererklärung',
      entityType: 'TASK',
      payload: {
        title: 'Steuererklärung',
        priority: 'HIGH',
        estimatedDurationMinutes: 120,
        latestEndAt: '2026-03-31T22:00:00.000Z',
        statusId: 'irgendein-status',
      },
    })
    expect(result.success).toBe(true)
    expect(result.success && result.data.payload).toEqual({
      title: 'Steuererklärung',
      estimatedDurationMinutes: 120,
    })
  })

  it('lässt einen Ausgang als Status einer Termin-Vorlage nicht zu', () => {
    expect(
      createTemplateSchema.safeParse({
        name: 'Coiffeur',
        entityType: 'EVENT',
        payload: { status: 'COMPLETED' },
      }).success,
    ).toBe(false)
  })
})

describe('realtimeEventSchema', () => {
  // Nie Nutzdaten, nur der Zeiger — ein Feld zu viel ist ein Fehler.
  it('weist jedes Feld über die fünf hinaus ab', () => {
    const zeiger = { entity_type: 'TASK', entity_id: 'x', op: 'updated', workspace_id: 'w' }
    expect(realtimeEventSchema.safeParse(zeiger).success).toBe(true)
    expect(realtimeEventSchema.safeParse({ ...zeiger, title: 'Geheimnis' }).success).toBe(false)
  })
})

describe('describeRule', () => {
  it('baut den Satz aus Auslöser, Bedingung und Aktionen', () => {
    expect(
      describeRule({
        triggerConfig: { type: 'TASK_COMPLETED' },
        conditionTree: { kind: 'LEAF', field: 'title', operator: 'contains', value: 'Coiffeur' },
        actions: [{ config: { type: 'CREATE_EVENT', templateId: null, fields: {} } }],
      }),
    ).toBe('Wenn: Aufgabe wird erledigt und die Bedingung zutrifft — dann: Termin vorschlagen')
  })
})

describe('previewScopeNote', () => {
  it('erklärt die Zahl nur bei zeitbasierten Auslösern', () => {
    expect(previewScopeNote('TASK_COMPLETED')).toBeNull()
    expect(previewScopeNote(undefined)).toBeNull()
    expect(previewScopeNote('BEFORE_DEADLINE')).toContain('nicht, wann')
  })
})

describe('eventPrefillToForm — Länge ohne feste Zeit', () => {
  // „Ein Coiffeur-Termin dauert eine Stunde" — wann, entscheidet der Mensch.
  it('reicht die Länge weiter, wenn es keinen Beginn gibt', () => {
    expect(eventPrefillToForm({ title: 'Coiffeur', durationMinutes: 60 }, ZONE)).toEqual({
      title: 'Coiffeur',
      durationMinutes: 60,
    })
  })

  it('verwendet bei festem Beginn das feste Ende', () => {
    const form = eventPrefillToForm(
      {
        startsAt: '2026-11-04T13:00:00.000Z',
        endsAt: '2026-11-04T14:30:00.000Z',
        durationMinutes: 60,
      },
      ZONE,
    )
    expect(form).toMatchObject({ startTime: '14:00', endTime: '15:30' })
    expect(form).not.toHaveProperty('durationMinutes')
  })
})
