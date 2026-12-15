import { describe, expect, it } from 'vitest'
import {
  AUTOMATION_TRIGGERS,
  describeTrigger,
  isTimeTrigger,
  triggerConfigSchema,
  triggerMatches,
  triggersFor,
  validateTriggerConfig,
  type TriggerConfig,
  type TriggerSignal,
} from './triggers.js'
import { findConditionField, SIGNAL_FIELDS } from './fields.js'

/**
 * Die Auslöser.
 *
 * Für jeden der acht mindestens ein Treffer und ein Nichttreffer — und die
 * zwei Fälle, an denen es sonst hängt: die Kategorie ohne Statustabelle und
 * „aus jedem Zustand".
 */

function signal(over: Partial<TriggerSignal>): TriggerSignal {
  return {
    trigger: 'STATUS_CHANGED',
    entityType: 'TASK',
    entityId: 'aufgabe-1',
    op: 'UPDATED',
    changes: [],
    triggerDate: null,
    ...over,
  }
}

describe('STATUS_CHANGED', () => {
  const wechsel = signal({
    trigger: 'STATUS_CHANGED',
    changes: [
      { field: 'statusId', from: 'offen-1', to: 'erledigt-1' },
      { field: 'statusCategory', from: 'OPEN', to: 'DONE' },
    ],
  })

  it('trifft über den konkreten Status', () => {
    const config: TriggerConfig = {
      type: 'STATUS_CHANGED',
      match: 'STATUS',
      from: null,
      to: ['erledigt-1'],
    }
    expect(triggerMatches(config, wechsel).fires).toBe(true)
  })

  // Das Signal trägt die Kategorie mit. Ohne sie müsste hier eine
  // Statustabelle nachgeschlagen werden — und die Vorschau im Builder ginge
  // nicht mehr ohne Datenbank.
  it('trifft über die Kategorie, ohne eine Statustabelle zu brauchen', () => {
    const config: TriggerConfig = {
      type: 'STATUS_CHANGED',
      match: 'CATEGORY',
      from: ['OPEN'],
      to: ['DONE'],
    }
    expect(triggerMatches(config, wechsel).fires).toBe(true)
  })

  it('trifft nicht bei einem anderen Zielzustand', () => {
    const config: TriggerConfig = {
      type: 'STATUS_CHANGED',
      match: 'CATEGORY',
      from: null,
      to: ['CANCELLED'],
    }
    expect(triggerMatches(config, wechsel)).toEqual({ fires: false, reason: 'TO' })
  })

  it('trifft nicht, wenn sich der Status gar nicht geändert hat', () => {
    const config: TriggerConfig = { type: 'STATUS_CHANGED', match: 'STATUS', from: null, to: null }
    const ohne = signal({ changes: [{ field: 'title', from: 'a', to: 'b' }] })
    expect(triggerMatches(config, ohne).fires).toBe(false)
  })
})

describe('TASK_COMPLETED', () => {
  it('trifft beim Abhaken und sonst nicht', () => {
    const config: TriggerConfig = { type: 'TASK_COMPLETED' }
    expect(
      triggerMatches(config, signal({ trigger: 'TASK_COMPLETED', op: 'COMPLETED' })).fires,
    ).toBe(true)
    expect(triggerMatches(config, signal({ trigger: 'TASK_COMPLETED', op: 'UPDATED' })).fires).toBe(
      false,
    )
  })
})

describe('EVENT_STATUS_CHANGED', () => {
  const nachgetragen = signal({
    trigger: 'EVENT_STATUS_CHANGED',
    entityType: 'EVENT',
    changes: [{ field: 'status', from: 'PLANNED', to: 'COMPLETED' }],
  })

  // `from: null` heisst „aus jedem Zustand" — der Normalfall für „wenn der
  // Termin stattgefunden hat".
  it('trifft mit „aus jedem Zustand"', () => {
    const config: TriggerConfig = { type: 'EVENT_STATUS_CHANGED', from: null, to: ['COMPLETED'] }
    expect(triggerMatches(config, nachgetragen).fires).toBe(true)
  })

  it('trifft nicht bei einem anderen Ausgangszustand', () => {
    const config: TriggerConfig = { type: 'EVENT_STATUS_CHANGED', from: ['PROVISIONAL'], to: null }
    expect(triggerMatches(config, nachgetragen)).toEqual({ fires: false, reason: 'FROM' })
  })
})

describe('ENTITY_CREATED und FIELD_CHANGED', () => {
  it('trifft beim Anlegen', () => {
    const config: TriggerConfig = { type: 'ENTITY_CREATED' }
    expect(triggerMatches(config, signal({ trigger: 'ENTITY_CREATED', op: 'CREATED' })).fires).toBe(
      true,
    )
    expect(triggerMatches(config, signal({ trigger: 'ENTITY_CREATED', op: 'UPDATED' })).fires).toBe(
      false,
    )
  })

  it('trifft, wenn eines der genannten Felder sich ändert', () => {
    const config: TriggerConfig = {
      type: 'FIELD_CHANGED',
      fields: ['estimatedDurationMinutes', 'latestEndAt'],
    }
    const trifft = signal({
      trigger: 'FIELD_CHANGED',
      changes: [{ field: 'estimatedDurationMinutes', from: 30, to: 60 }],
    })
    const trifftNicht = signal({
      trigger: 'FIELD_CHANGED',
      changes: [{ field: 'title', from: 'a', to: 'b' }],
    })
    expect(triggerMatches(config, trifft).fires).toBe(true)
    expect(triggerMatches(config, trifftNicht).fires).toBe(false)
  })
})

describe('Zeitbasierte Auslöser', () => {
  // Sie weckt der minütliche Job über eine Abfrage, nicht ein Signal.
  it.each([
    { type: 'DATE_REACHED', anchorField: 'latestEndAt', offsetDays: -1, atLocalTime: '08:00' },
    { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
    { type: 'EVENT_ENDED', graceMinutes: 30 },
  ] as TriggerConfig[])('$type antwortet auf kein Signal', (config) => {
    expect(isTimeTrigger(config.type)).toBe(true)
    expect(triggerMatches(config, signal({ trigger: config.type }))).toEqual({
      fires: false,
      reason: 'TIME_BASED',
    })
  })
})

describe('Ein Signal eines anderen Auslösers', () => {
  it('trifft nie', () => {
    const config: TriggerConfig = { type: 'TASK_COMPLETED' }
    expect(
      triggerMatches(config, signal({ trigger: 'STATUS_CHANGED', op: 'COMPLETED' })).fires,
    ).toBe(false)
  })
})

describe('triggersFor', () => {
  it('bietet Aufgaben und Terminen nur ihre Auslöser an', () => {
    expect(triggersFor('TASK')).toContain('TASK_COMPLETED')
    expect(triggersFor('TASK')).not.toContain('EVENT_ENDED')
    expect(triggersFor('EVENT')).toContain('EVENT_ENDED')
    expect(triggersFor('EVENT')).not.toContain('BEFORE_DEADLINE')
    expect(triggersFor('EVENT')).toContain('FIELD_CHANGED')
  })
})

describe('validateTriggerConfig', () => {
  it('weist einen Auslöser der falschen Objektart ab', () => {
    expect(validateTriggerConfig({ type: 'TASK_COMPLETED' }, 'EVENT')[0]?.code).toBe(
      'TRIGGER_NOT_FOR_ENTITY',
    )
  })

  it('weist ein unbekanntes Feld ab', () => {
    expect(
      validateTriggerConfig({ type: 'FIELD_CHANGED', fields: ['erfunden'] }, 'TASK')[0]?.code,
    ).toBe('UNKNOWN_FIELD')
  })

  it('verlangt beim Datumsauslöser ein Datumsfeld', () => {
    expect(
      validateTriggerConfig(
        { type: 'DATE_REACHED', anchorField: 'title', offsetDays: 0, atLocalTime: '08:00' },
        'TASK',
      )[0]?.code,
    ).toBe('FIELD_NOT_DATE')
    expect(
      validateTriggerConfig(
        { type: 'DATE_REACHED', anchorField: 'latestEndAt', offsetDays: 0, atLocalTime: '08:00' },
        'TASK',
      ),
    ).toEqual([])
  })
})

describe('Schema', () => {
  // Eine leere Liste hiesse „aus keinem Zustand" und damit „nie".
  it('weist eine leere Zustandsliste ab', () => {
    expect(
      triggerConfigSchema.safeParse({ type: 'EVENT_STATUS_CHANGED', from: [], to: null }).success,
    ).toBe(false)
  })

  it('weist eine unlesbare Uhrzeit ab', () => {
    expect(
      triggerConfigSchema.safeParse({ type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '8 Uhr' })
        .success,
    ).toBe(false)
  })
})

describe('describeTrigger', () => {
  it('beschreibt jeden Auslöser in einem Satz', () => {
    const beispiele: Record<string, TriggerConfig> = {
      STATUS_CHANGED: { type: 'STATUS_CHANGED', match: 'CATEGORY', from: null, to: ['DONE'] },
      TASK_COMPLETED: { type: 'TASK_COMPLETED' },
      EVENT_STATUS_CHANGED: { type: 'EVENT_STATUS_CHANGED', from: null, to: ['COMPLETED'] },
      ENTITY_CREATED: { type: 'ENTITY_CREATED' },
      FIELD_CHANGED: { type: 'FIELD_CHANGED', fields: ['title'] },
      DATE_REACHED: {
        type: 'DATE_REACHED',
        anchorField: 'latestEndAt',
        offsetDays: -2,
        atLocalTime: '08:00',
      },
      BEFORE_DEADLINE: { type: 'BEFORE_DEADLINE', days: 3, atLocalTime: '08:00' },
      EVENT_ENDED: { type: 'EVENT_ENDED', graceMinutes: 0 },
    }
    for (const trigger of AUTOMATION_TRIGGERS) {
      expect(describeTrigger(beispiele[trigger]!).length).toBeGreaterThan(5)
    }
    expect(describeTrigger(beispiele.BEFORE_DEADLINE!)).toBe('3 Tage vor der Deadline, um 08:00')
    expect(describeTrigger(beispiele.DATE_REACHED!)).toBe(
      '2 Tage vor „Spätestens abschliessen", um 08:00',
    )
  })

  // Ausgeschaltete Regeln von vor dem Wegfall der Priorität zeigen kein rohes «priority».
  it('nennt Felder mit ihrer Beschriftung, auch die frühere Priorität', () => {
    expect(describeTrigger({ type: 'FIELD_CHANGED', fields: ['title', 'priority'] })).toBe(
      'Eines dieser Felder ändert sich: Titel, Priorität (gibt es nicht mehr)',
    )
  })
})

describe('validateTriggerConfig — Kategorien', () => {
  it('weist bei Kategorie-Abgleich einen unbekannten Wert ab', () => {
    const problems = validateTriggerConfig(
      { type: 'STATUS_CHANGED', match: 'CATEGORY', from: null, to: ['FERTIG'] },
      'TASK',
    )
    expect(problems.map((p) => p.code)).toEqual(['UNKNOWN_CATEGORY'])
  })

  it('nimmt bekannte Kategorien an', () => {
    expect(
      validateTriggerConfig(
        { type: 'STATUS_CHANGED', match: 'CATEGORY', from: ['OPEN', 'ACTIVE'], to: ['DONE'] },
        'TASK',
      ),
    ).toEqual([])
  })
})

describe('„Feld ändert sich" auf gemeldete Felder', () => {
  it('nimmt nur Felder, die es im Katalog gibt', () => {
    for (const entityType of ['TASK', 'EVENT'] as const) {
      for (const key of SIGNAL_FIELDS[entityType]) {
        expect(findConditionField(entityType, key), `${entityType}.${key}`).not.toBeNull()
      }
    }
  })

  it('weist berechnete Felder ab, die kein Schreibvorgang meldet', () => {
    const problems = validateTriggerConfig(
      { type: 'FIELD_CHANGED', fields: ['openSubtaskCount', 'title'] },
      'TASK',
    )
    expect(problems.map((problem) => problem.code)).toEqual(['FIELD_NOT_OBSERVABLE'])
    expect(
      validateTriggerConfig({ type: 'FIELD_CHANGED', fields: ['seriesId'] }, 'EVENT')[0]?.code,
    ).toBe('FIELD_NOT_OBSERVABLE')
  })
})
