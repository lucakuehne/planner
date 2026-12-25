import { describe, expect, it } from 'vitest'
import {
  addMinutesToTime,
  applyEventTemplate,
  applyTaskTemplate,
  describeTemplate,
  eventFormToPayload,
  eventTemplateToForm,
  taskFormToPayload,
  taskTemplateToForm,
  templatePlaces,
  withTemplatePlaces,
} from './useTemplates'

const leeresAufgabenFormular = {
  title: '',
  descriptionMd: '',
  estimatedDurationMinutes: '',
  tagIds: [] as string[],
  latestEndAt: '2026-10-01',
}

const leeresTerminFormular = {
  title: '',
  descriptionMd: '',
  location: '',
  isAllDay: false,
  day: '2026-11-04',
  startTime: '14:00',
  endTime: '15:00',
  travelBeforeMinutes: '',
  travelAfterMinutes: '',
  status: 'PLANNED',
  blocksCapacity: false,
  tagIds: [] as string[],
}

describe('applyTaskTemplate', () => {
  it('füllt die Felder, die die Vorlage kennt, und lässt die übrigen stehen', () => {
    const { form, extras } = applyTaskTemplate(leeresAufgabenFormular, {
      title: 'Steuererklärung',
      estimatedDurationMinutes: 180,
      tagIds: ['t1'],
    })
    expect(form).toEqual({
      ...leeresAufgabenFormular,
      title: 'Steuererklärung',
      estimatedDurationMinutes: '180',
      tagIds: ['t1'],
    })
    expect(extras).toEqual({})
  })

  // „Der Rest wird ergänzt oder überschrieben" — aber nicht gelöscht.
  it('überschreibt einen getippten Titel nicht mit nichts', () => {
    const { form } = applyTaskTemplate(
      { ...leeresAufgabenFormular, title: 'Schon getippt' },
      {
        estimatedDurationMinutes: 30,
      },
    )
    expect(form.title).toBe('Schon getippt')
  })

  it('reicht Werte ohne Formularfeld als extras weiter', () => {
    const { extras } = applyTaskTemplate(leeresAufgabenFormular, {
      title: 'x',
      reminderOffsetMinutes: 1440,
      assigneeUserId: 'u1',
    })
    expect(extras).toEqual({ reminderOffsetMinutes: 1440, assigneeUserId: 'u1' })
  })
})

describe('applyEventTemplate', () => {
  it('macht aus der Länge die Endzeit ab dem gewählten Beginn', () => {
    const { form } = applyEventTemplate(leeresTerminFormular, {
      title: 'Coiffeur',
      location: 'Salon Meier',
      durationMinutes: 90,
      travelBeforeMinutes: 15,
    })
    expect(form).toMatchObject({
      title: 'Coiffeur',
      location: 'Salon Meier',
      startTime: '14:00',
      endTime: '15:30',
      travelBeforeMinutes: '15',
      day: '2026-11-04',
    })
  })

  it('endet spätestens um 23:59 statt vor dem Beginn', () => {
    const { form } = applyEventTemplate(
      { ...leeresTerminFormular, startTime: '22:00' },
      {
        durationMinutes: 180,
      },
    )
    expect(form.endTime).toBe('23:59')
  })

  it('übernimmt ganztägig und provisorisch', () => {
    const { form } = applyEventTemplate(leeresTerminFormular, {
      isAllDay: true,
      status: 'PROVISIONAL',
    })
    expect(form.isAllDay).toBe(true)
    expect(form.status).toBe('PROVISIONAL')
  })
})

describe('Editor: Formular ↔ Vorlage', () => {
  it('speichert leere Felder nicht als leere Werte', () => {
    expect(taskFormToPayload(taskTemplateToForm({}))).toEqual({})
    expect(eventFormToPayload(eventTemplateToForm({}))).toEqual({})
  })

  it('übersteht den Rundweg einer Aufgaben-Vorlage unverändert', () => {
    const payload = {
      title: 'Offerte',
      estimatedDurationMinutes: 45,
      tagIds: ['a'],
    }
    expect(taskFormToPayload(taskTemplateToForm(payload), payload)).toEqual(payload)
  })

  it('übersteht den Rundweg einer Termin-Vorlage unverändert', () => {
    const payload = {
      title: 'Arzt',
      location: 'Praxis',
      durationMinutes: 30,
      travelBeforeMinutes: 20,
      travelAfterMinutes: 20,
      status: 'PROVISIONAL',
    }
    expect(eventFormToPayload(eventTemplateToForm(payload), payload)).toEqual(payload)
  })

  it('lässt Werte ohne Editorfeld beim Speichern stehen', () => {
    const original = { title: 'Alt', reminderOffsetMinutes: 60 }
    const form = { ...taskTemplateToForm(original), title: 'Neu' }
    expect(taskFormToPayload(form, original)).toEqual({ title: 'Neu', reminderOffsetMinutes: 60 })
  })

  // Reisezeit und Dauer gehören zu zeitgebundenen Terminen; eine
  // Kapazitätssperre zu ganztägigen.
  it('schreibt bei ganztägig keine Dauer und keine Reisezeit', () => {
    const form = {
      ...eventTemplateToForm({}),
      isAllDay: true,
      durationMinutes: '60',
      travelBeforeMinutes: '10',
      blocksCapacity: true,
    }
    expect(eventFormToPayload(form)).toEqual({ isAllDay: true, blocksCapacity: true })
  })
})

describe('describeTemplate', () => {
  it('fasst eine Termin-Vorlage in einer Zeile zusammen', () => {
    expect(
      describeTemplate({
        entityType: 'EVENT',
        items: [
          {
            id: 'i',
            position: 0,
            parentItemId: null,
            entityType: 'EVENT',
            payload: {
              title: 'Coiffeur',
              durationMinutes: 60,
              location: 'Meier',
              travelBeforeMinutes: 15,
            },
          },
        ],
      }),
    ).toBe('„Coiffeur" · 1 h · Meier · 15 min Reisezeit')
  })

  it('nennt «Nicht nötig» (Vervollständigen)', () => {
    expect(
      describeTemplate({
        entityType: 'TASK',
        items: [
          {
            id: 'i',
            position: 0,
            parentItemId: null,
            entityType: 'TASK',
            payload: { title: 'Coiffeur anrufen', notNeeded: ['PLACE'] },
          },
        ],
      }),
    ).toBe('„Coiffeur anrufen" · Nicht nötig: Ort')
  })

  it('zählt die Schritte', () => {
    const item = (position: number, payload: Record<string, unknown>) => ({
      id: `i${position}`,
      position,
      parentItemId: position === 0 ? null : 'i0',
      entityType: 'TASK' as const,
      payload,
    })
    expect(
      describeTemplate({
        entityType: 'TASK',
        items: [
          item(0, { title: 'Wäsche waschen', estimatedDurationMinutes: 15 }),
          item(1, { title: 'Maschine füllen' }),
          item(2, { title: 'In den Trockner' }),
        ],
      }),
    ).toBe('„Wäsche waschen" · 15 min · 2 Schritte')
  })

  it('sagt es, wenn eine Vorlage nichts vorbefüllt', () => {
    expect(
      describeTemplate({
        entityType: 'TASK',
        items: [{ id: 'i', position: 0, parentItemId: null, entityType: 'TASK', payload: {} }],
      }),
    ).toBe('ohne Werte')
  })
})

describe('addMinutesToTime', () => {
  it('rechnet über die volle Stunde', () => {
    expect(addMinutesToTime('09:45', 30)).toBe('10:15')
  })
})

describe('Orte und «Nicht nötig» im Vorlagen-Editor', () => {
  it('liest und schreibt mögliche Orte und Marken einer Aufgaben-Vorlage', () => {
    const places = templatePlaces({ placeIds: ['a', 'b'], notNeeded: ['PLACE', 'X'] })
    expect(places).toEqual({ placeIds: ['a', 'b'], placeId: null, notNeeded: ['PLACE'] })
    expect(
      withTemplatePlaces({ title: 'Auto waschen' }, 'TASK', {
        placeIds: ['a'],
        placeId: null,
        notNeeded: ['PLACE', 'DURATION'],
      }),
    ).toEqual({ title: 'Auto waschen', placeIds: ['a'], notNeeded: ['DURATION', 'PLACE'] })
    // Leer fällt weg, wie leere Felder.
    expect(
      withTemplatePlaces({ title: 'x', placeIds: ['a'], notNeeded: ['PLACE'] }, 'TASK', {
        placeIds: [],
        placeId: null,
        notNeeded: [],
      }),
    ).toEqual({ title: 'x' })
  })

  it('Termin: der Ort aus der Liste nur mit Text; nur die Marke «Ort»', () => {
    expect(
      withTemplatePlaces({ location: 'Coiffeur Meier' }, 'EVENT', {
        placeIds: [],
        placeId: 'p1',
        notNeeded: ['PLACE', 'DURATION'],
      }),
    ).toEqual({ location: 'Coiffeur Meier', placeId: 'p1', notNeeded: ['PLACE'] })
    expect(withTemplatePlaces({}, 'EVENT', { placeIds: [], placeId: 'p1', notNeeded: [] })).toEqual(
      {},
    )
  })
})
