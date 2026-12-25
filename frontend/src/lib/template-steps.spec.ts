import type { StepTemplatePayload, TaskDto, TemplateDto } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import {
  repeatNote,
  templateExtrasText,
  templateLossText,
  templateOptionText,
  templateSavedText,
  templateStepCount,
  templateStepText,
} from './template-steps'

const template = (steps: number): Pick<TemplateDto, 'name' | 'items'> => ({
  name: 'Wäsche waschen',
  items: Array.from({ length: steps + 1 }, (_, position) => ({
    id: `i${position}`,
    position,
    parentItemId: position === 0 ? null : 'i0',
    entityType: 'TASK' as const,
    payload: {},
  })),
})

const step = (over: Partial<StepTemplatePayload> = {}): StepTemplatePayload => ({
  title: 'In den Trockner',
  afterPrevious: false,
  waitMinutesAfterPrevious: null,
  ...over,
})

const origin = (stepCount: number): TaskDto['template'] => ({ id: 'v', name: 'Wäsche', stepCount })

describe('templateOptionText', () => {
  it('nennt die Schritte, wenn es welche gibt', () => {
    expect(templateOptionText(template(3))).toBe('Wäsche waschen · 3 Schritte')
    expect(templateOptionText(template(1))).toBe('Wäsche waschen · 1 Schritt')
    expect(templateOptionText(template(0))).toBe('Wäsche waschen')
  })

  it('zählt die Wurzel nicht mit', () => {
    expect(templateStepCount(template(0))).toBe(0)
    expect(templateStepCount(template(2))).toBe(2)
  })
})

describe('templateStepText', () => {
  const places = new Map([['w', 'Waschküche']])

  it('nennt nur, was zutrifft', () => {
    expect(templateStepText(step(), places)).toBe('')
    expect(
      templateStepText(
        step({
          estimatedDurationMinutes: 10,
          afterPrevious: true,
          waitMinutesAfterPrevious: 90,
          placeIds: ['w'],
        }),
        places,
      ),
    ).toBe('10 min · nach vorherigem · Wartezeit 1 h 30 min · Waschküche')
  })

  it('lässt Orte weg, die es nicht mehr gibt', () => {
    expect(templateStepText(step({ placeIds: ['weg', 'w'] }), places)).toBe('Waschküche')
    expect(templateStepText(step({ placeIds: ['weg'] }), places)).toBe('')
  })
})

describe('templateExtrasText', () => {
  const places = new Map([['w', 'Waschküche']])
  const withRoot = (payload: Record<string, unknown>) => {
    const [root, ...steps] = template(2).items
    return { items: [{ ...root!, payload }, ...steps] }
  }
  const empty = { description: null, estimatedMinutes: null, places: [], tagIds: [] }
  const full = withRoot({
    title: 'Wäsche',
    descriptionMd: 'Feines separat',
    estimatedDurationMinutes: 120,
    placeIds: ['weg', 'w'],
    tagIds: ['t'],
  })

  it('nennt, was die Vorlage ergänzt', () => {
    expect(templateExtrasText(full, empty, places)).toBe(
      'Dazu aus der Vorlage: Dauer 2 h · Orte Waschküche · Beschreibung',
    )
  })

  it('nennt Erinnerung und Zuständigkeit, die auf der Karte sonst nicht stehen', () => {
    const root = withRoot({ title: 'Wäsche', reminderOffsetMinutes: 0, assigneeUserId: 'u' })
    expect(templateExtrasText(root, empty, places)).toBe(
      'Dazu aus der Vorlage: Erinnerung · Zuständigkeit',
    )
  })

  it('schweigt zu allem, was schon auf der Karte steht oder fehlt', () => {
    expect(
      templateExtrasText(
        full,
        {
          ...empty,
          description: 'nur Buntes',
          estimatedMinutes: 30,
          places: [{ kind: 'NEW', newShop: 'Waschsalon' }],
        },
        places,
      ),
    ).toBeNull()
    expect(templateExtrasText(withRoot({ placeIds: ['weg'] }), empty, places)).toBeNull()
  })
})

describe('templateLossText', () => {
  const loss = (name: string, blocker: string) => ({ step: name, blocker })

  it('schweigt ohne Verlust', () => {
    expect(templateLossText([])).toBeNull()
  })

  it('nennt höchstens zwei mit Namen', () => {
    const all = [loss('C', 'A'), loss('D', 'B'), loss('E', 'A'), loss('F', 'A')]
    expect(templateLossText(all.slice(0, 1))).toBe('Nicht übernommen: «C» wartet auch auf «A».')
    expect(templateLossText(all.slice(0, 2))).toBe(
      'Nicht übernommen: «C» wartet auch auf «A», «D» auch auf «B».',
    )
    expect(templateLossText(all.slice(0, 3))).toBe(
      'Nicht übernommen: «C» wartet auch auf «A», «D» auch auf «B» und 1 weitere Abhängigkeit.',
    )
    expect(templateLossText(all)).toBe(
      'Nicht übernommen: «C» wartet auch auf «A», «D» auch auf «B» und 2 weitere Abhängigkeiten.',
    )
  })
})

describe('templateSavedText', () => {
  const done = {
    statusCategory: 'DONE' as const,
    afterCompletion: { count: 1, unit: 'WEEK' as const },
    parentTaskId: null,
  }
  const plain = 'Vorlage „Wäsche" gespeichert.'

  it('sagt es, wenn die nächste Aufgabe schon da ist', () => {
    expect(templateSavedText('Wäsche', 3, done)).toBe(
      `${plain} Diese Schritte gelten ab der übernächsten Wiederholung.`,
    )
  })

  it('bleibt sonst kurz', () => {
    expect(templateSavedText('Wäsche', 3)).toBe(plain)
    expect(templateSavedText('Wäsche', 0, done)).toBe(plain)
    expect(templateSavedText('Wäsche', 3, { ...done, statusCategory: 'OPEN' })).toBe(plain)
    expect(templateSavedText('Wäsche', 3, { ...done, afterCompletion: null })).toBe(plain)
    expect(templateSavedText('Wäsche', 3, { ...done, parentTaskId: 'eltern' })).toBe(plain)
  })
})

describe('repeatNote', () => {
  const task = { parentTaskId: null, subtaskCount: 3, template: null }

  it('warnt, wenn die Schritte bei der Wiederholung fehlen werden', () => {
    const missing = { text: 'Schritte werden bei der Wiederholung nicht übernommen.', save: true }
    expect(repeatNote(task, true)).toEqual(missing)
    expect(repeatNote({ ...task, template: origin(0) }, true)).toEqual(missing)
  })

  it('nennt die Vorlage, aus der sie kommen', () => {
    expect(repeatNote({ ...task, template: origin(3) }, true)).toEqual({
      text: 'Die Schritte kommen bei der Wiederholung aus der Vorlage «Wäsche».',
      save: false,
    })
  })

  it('schweigt ohne Wiederholung, ohne Schritte, beim Anlegen und an einem Schritt', () => {
    expect(repeatNote(task, false)).toBeNull()
    expect(repeatNote({ ...task, subtaskCount: 0 }, true)).toBeNull()
    expect(repeatNote({ ...task, parentTaskId: 'eltern' }, true)).toBeNull()
    expect(repeatNote(null, true)).toBeNull()
  })
})
