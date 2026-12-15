import { describe, expect, it } from 'vitest'
import {
  actionConfigSchema,
  automationWritableFields,
  describeAction,
  isAutomationWritable,
  resolveActionFields,
  resolveActionTarget,
  validateActionConfig,
  type ActionConfig,
} from './actions.js'

/**
 * Die Aktionen.
 *
 * Geprüft wird vor allem, was eine Regel **nicht** darf — und dass die
 * Grenzen beim Speichern greifen, nicht erst nachts beim Auslösen.
 */
const JETZT = new Date('2026-09-23T14:37:00+02:00')
const ZONE = 'Europe/Zurich'

describe('Was eine Regel schreiben darf', () => {
  it('schliesst Projekt, Elternteil und Wiederholung aus', () => {
    const felder = automationWritableFields('TASK')
    expect(felder).toContain('title')
    expect(felder).toContain('latestEndAt')
    expect(felder).not.toContain('projectId')
    expect(felder).not.toContain('parentTaskId')
    expect(felder).not.toContain('afterCompletion')
  })

  it('leitet die Felder aus dem Vertrag ab, nicht aus einer eigenen Liste', () => {
    expect(isAutomationWritable('EVENT', 'location')).toBe(true)
    expect(isAutomationWritable('TASK', 'location')).toBe(false)
    expect(isAutomationWritable('EVENT', 'reminderOffsets')).toBe(false)
  })
})

describe('validateActionConfig', () => {
  const folgeaufgabe: ActionConfig = {
    type: 'CREATE_TASK',
    templateId: null,
    asSubtaskOfTrigger: false,
    fields: {
      title: { kind: 'LITERAL', value: 'Coiffeur-Termin abmachen' },
      latestEndAt: { kind: 'EXPRESSION', expression: '+6w' },
    },
  }

  it('lässt eine saubere Folgeaufgabe durch', () => {
    expect(validateActionConfig(folgeaufgabe, 'TASK', 'TASK_COMPLETED')).toEqual([])
  })

  it('weist ein Feld ab, das eine Regel nicht setzen darf', () => {
    const config: ActionConfig = {
      type: 'UPDATE_FIELDS',
      target: 'TRIGGER',
      // Unteraufgaben entstehen über `asSubtaskOfTrigger`, nicht über ein umgehängtes Feld.
      fields: { parentTaskId: { kind: 'LITERAL', value: 'andere-aufgabe' } },
    }
    expect(validateActionConfig(config, 'TASK', 'TASK_COMPLETED')[0]?.code).toBe('NOT_WRITABLE')
  })

  it('weist ein Feld ab, das es gar nicht gibt', () => {
    const config: ActionConfig = {
      type: 'UPDATE_FIELDS',
      target: 'TRIGGER',
      fields: { erfunden: { kind: 'LITERAL', value: 'x' } },
    }
    expect(validateActionConfig(config, 'TASK', 'TASK_COMPLETED')[0]?.code).toBe('UNKNOWN_FIELD')
  })

  // Ein Titel „+6w Nachfassen" darf nicht still zu einem Datum werden — und
  // umgekehrt darf ein Datumsausdruck nicht in einem Textfeld landen.
  it('weist einen Datumsausdruck in einem Nicht-Datumsfeld ab', () => {
    const config: ActionConfig = {
      type: 'UPDATE_FIELDS',
      target: 'TRIGGER',
      fields: { title: { kind: 'EXPRESSION', expression: '+6w' } },
    }
    expect(validateActionConfig(config, 'TASK', 'TASK_COMPLETED')[0]?.code).toBe(
      'EXPRESSION_ON_NON_DATE',
    )
  })

  // Ein Termin-Vorschlag braucht jemanden, dem er vorgelegt wird.
  it('weist einen Termin-Vorschlag unter einem zeitgesteuerten Auslöser ab', () => {
    const config: ActionConfig = { type: 'CREATE_EVENT', templateId: null, fields: {} }
    expect(validateActionConfig(config, 'TASK', 'BEFORE_DEADLINE')[0]?.code).toBe(
      'INTERACTIVE_WITH_TIME_TRIGGER',
    )
    expect(validateActionConfig(config, 'TASK', 'TASK_COMPLETED')).toEqual([])
  })

  it('weist „übergeordnete Aufgabe" an einem Termin ab', () => {
    const config: ActionConfig = { type: 'ADD_COMMENT', target: 'PARENT_TASK', bodyMd: 'Hallo' }
    expect(validateActionConfig(config, 'EVENT', 'EVENT_STATUS_CHANGED')[0]?.code).toBe(
      'NO_PARENT_POSSIBLE',
    )
  })

  // Eine Termin-Aktion schreibt Terminfelder, auch wenn die Regel an einer
  // Aufgabe hängt — `location` ist dort also erlaubt.
  it('prüft die Felder gegen das Objekt, das entsteht', () => {
    const config: ActionConfig = {
      type: 'CREATE_EVENT',
      templateId: null,
      fields: { location: { kind: 'LITERAL', value: 'Coiffeur Meier' } },
    }
    expect(validateActionConfig(config, 'TASK', 'TASK_COMPLETED')).toEqual([])
  })
})

describe('resolveActionTarget', () => {
  const ausloeser = { entityType: 'TASK' as const, entityId: 'kind', parentTaskId: 'eltern' }

  it('zeigt auf das auslösende Objekt oder seinen Elternteil', () => {
    expect(
      resolveActionTarget({ type: 'UPDATE_FIELDS', target: 'TRIGGER', fields: {} }, ausloeser),
    ).toEqual({ kind: 'EXISTING', entityType: 'TASK', entityId: 'kind' })
    expect(
      resolveActionTarget({ type: 'UPDATE_FIELDS', target: 'PARENT_TASK', fields: {} }, ausloeser),
    ).toEqual({ kind: 'EXISTING', entityType: 'TASK', entityId: 'eltern' })
  })

  it('meldet einen fehlenden Elternteil, statt irgendwo hinzuschreiben', () => {
    expect(
      resolveActionTarget(
        { type: 'UPDATE_FIELDS', target: 'PARENT_TASK', fields: {} },
        { ...ausloeser, parentTaskId: null },
      ),
    ).toEqual({ kind: 'MISSING' })
  })

  it('unterscheidet Neues und Unverändertes', () => {
    expect(
      resolveActionTarget(
        { type: 'CREATE_TASK', templateId: null, fields: {}, asSubtaskOfTrigger: false },
        ausloeser,
      ),
    ).toEqual({ kind: 'NEW', entityType: 'TASK' })
    expect(resolveActionTarget({ type: 'NOTIFY', message: 'x' }, ausloeser)).toEqual({
      kind: 'NONE',
    })
  })
})

describe('resolveActionFields', () => {
  it('legt die Aktion über die Vorlage und löst Ausdrücke auf', () => {
    const { fields, problems } = resolveActionFields(
      {
        title: { kind: 'LITERAL', value: 'Coiffeur-Termin abmachen' },
        latestEndAt: { kind: 'EXPRESSION', expression: '+6w' },
      },
      {
        now: JETZT,
        zone: ZONE,
        template: { title: 'Aus der Vorlage', estimatedDurationMinutes: 15 },
      },
    )
    expect(problems).toEqual([])
    expect(fields).toEqual({
      title: 'Coiffeur-Termin abmachen',
      estimatedDurationMinutes: 15,
      latestEndAt: new Date('2026-11-04T00:00:00+01:00').toISOString(),
    })
  })

  it('macht aus einem Ausdruck in einem Kalenderdatum einen lokalen Tag', () => {
    const { fields } = resolveActionFields(
      { startDate: { kind: 'EXPRESSION', expression: '+2d' } },
      { now: JETZT, zone: ZONE, template: null },
    )
    expect(fields.startDate).toBe('2026-09-25')
  })

  // Das Feld nicht still weglassen: eine Aufgabe ohne die Deadline, die die
  // Regel ihr geben wollte, wäre schlimmer als keine.
  it('meldet einen unauswertbaren Ausdruck als Problem', () => {
    const { fields, problems } = resolveActionFields(
      { latestEndAt: { kind: 'EXPRESSION', expression: 'naechste Woche' } },
      { now: JETZT, zone: ZONE, template: null },
    )
    expect(problems[0]?.code).toBe('BAD_EXPRESSION')
    expect(fields).not.toHaveProperty('latestEndAt')
  })
})

describe('Schema', () => {
  it('weist einen ungültigen Ausdruck schon beim Speichern ab', () => {
    const roh = {
      type: 'UPDATE_FIELDS',
      target: 'TRIGGER',
      fields: { latestEndAt: { kind: 'EXPRESSION', expression: 'naechste Woche' } },
    }
    expect(actionConfigSchema.safeParse(roh).success).toBe(false)
  })

  it('weist einen leeren Hinweis ab', () => {
    expect(actionConfigSchema.safeParse({ type: 'NOTIFY', message: '   ' }).success).toBe(false)
  })
})

describe('describeAction', () => {
  it('beschreibt jede Aktion', () => {
    expect(describeAction({ type: 'CREATE_EVENT', templateId: null, fields: {} })).toBe(
      'Termin vorschlagen',
    )
    expect(
      describeAction({
        type: 'UPDATE_FIELDS',
        target: 'PARENT_TASK',
        fields: { estimatedDurationMinutes: { kind: 'LITERAL', value: 30 } },
      }),
    ).toBe('estimatedDurationMinutes ändern an der übergeordneten Aufgabe')
  })
})

describe('validateActionConfig — wörtliche Werte', () => {
  // Beim Speichern und nicht erst beim Auslösen: eine ungültige Dauer
  // flöge sonst nachts als Fehlschlag auf.
  it('weist einen Wert ab, den das Formular nicht annähme', () => {
    const problems = validateActionConfig(
      {
        type: 'UPDATE_FIELDS',
        target: 'TRIGGER',
        fields: { estimatedDurationMinutes: { kind: 'LITERAL', value: -5 } },
      },
      'TASK',
      'TASK_COMPLETED',
    )
    expect(problems.map((p) => p.code)).toEqual(['INVALID_VALUE'])
  })

  // Die Priorität gibt es nicht mehr (eigene Reihenfolge statt Priorität).
  it('kennt die Priorität nicht mehr', () => {
    const problems = validateActionConfig(
      {
        type: 'UPDATE_FIELDS',
        target: 'TRIGGER',
        fields: { priority: { kind: 'LITERAL', value: 'HIGH' } },
      },
      'TASK',
      'TASK_COMPLETED',
    )
    expect(problems.map((p) => p.code)).toEqual(['UNKNOWN_FIELD'])
  })

  it('weist einen leeren Titel für eine neue Aufgabe ab', () => {
    const problems = validateActionConfig(
      {
        type: 'CREATE_TASK',
        templateId: null,
        asSubtaskOfTrigger: false,
        fields: { title: { kind: 'LITERAL', value: null } },
      },
      'TASK',
      'TASK_COMPLETED',
    )
    expect(problems.map((p) => p.code)).toEqual(['INVALID_VALUE'])
  })

  it('nimmt gültige Werte an', () => {
    expect(
      validateActionConfig(
        {
          type: 'UPDATE_FIELDS',
          target: 'TRIGGER',
          fields: {
            title: { kind: 'LITERAL', value: 'Neu' },
            estimatedDurationMinutes: { kind: 'LITERAL', value: 30 },
            latestEndAt: { kind: 'EXPRESSION', expression: 'today + 1w' },
          },
        },
        'TASK',
        'TASK_COMPLETED',
      ),
    ).toEqual([])
  })
})

describe('validateActionConfig — Unteraufgabe unter einem Termin', () => {
  it('lehnt eine Unteraufgabe des auslösenden Termins ab', () => {
    const problems = validateActionConfig(
      {
        type: 'CREATE_TASK',
        templateId: null,
        asSubtaskOfTrigger: true,
        fields: { title: { kind: 'LITERAL', value: 'Nachbereiten' } },
      },
      'EVENT',
      'EVENT_STATUS_CHANGED',
    )
    expect(problems.map((p) => p.code)).toEqual(['NO_PARENT_POSSIBLE'])
  })
})
