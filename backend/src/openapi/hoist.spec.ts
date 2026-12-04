import { automationRuleSchema, createAutomationRuleSchema } from '@planner/shared'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { hoistDefinitions, hoistedSchemas } from './hoist'

/**
 * Das Heben rekursiver Teilschemata.
 *
 * Geprüft am echten Bedingungsbaum: danach darf kein Verweis mehr auf
 * `#/definitions/…` zeigen, und jeder Verweis muss ein Ziel haben.
 */

function refs(node: unknown): string[] {
  const text = JSON.stringify(node)
  return [...text.matchAll(/"\$ref":"([^"]+)"/g)].map((m) => m[1]!)
}

describe('hoistDefinitions', () => {
  it('lässt ein Schema ohne Rekursion unverändert', () => {
    const flach = z.toJSONSchema(z.object({ a: z.string() }), { target: 'openapi-3.0' })
    expect(hoistDefinitions(flach as Record<string, unknown>, 'Output')).toEqual(flach)
  })

  it('hebt den Bedingungsbaum und schreibt jeden Verweis um', () => {
    const roh = z.toJSONSchema(automationRuleSchema, { target: 'openapi-3.0', io: 'output' })
    const gehoben = hoistDefinitions(roh as Record<string, unknown>, 'Output')

    expect(gehoben).not.toHaveProperty('definitions')
    const verweise = refs(gehoben)
    expect(verweise.length).toBeGreaterThan(0)
    expect(verweise.every((ref) => ref.startsWith('#/components/schemas/'))).toBe(true)
  })

  it('findet für jeden Verweis ein Ziel — auch innerhalb der gehobenen Schemata', () => {
    hoistDefinitions(
      z.toJSONSchema(createAutomationRuleSchema, { target: 'openapi-3.0', io: 'input' }) as Record<
        string,
        unknown
      >,
      'Input',
    )
    const komponenten = hoistedSchemas()
    for (const ref of refs(komponenten)) {
      const name = ref.replace('#/components/schemas/', '')
      expect(komponenten, `Verweis ${ref} zeigt ins Leere`).toHaveProperty(name)
    }
  })

  // Eingabe und Ausgabe unterscheiden sich tatsächlich — derselbe Name für
  // beide wäre ein stiller Widerspruch.
  it('führt Eingabe und Ausgabe unter getrennten Namen', () => {
    const komponenten = hoistedSchemas()
    expect(komponenten).toHaveProperty('ConditionNodeInput')
    expect(komponenten).toHaveProperty('ConditionNodeOutput')
  })

  it('verträgt es, dasselbe Schema mehrfach zu heben', () => {
    const roh = z.toJSONSchema(automationRuleSchema, { target: 'openapi-3.0', io: 'output' })
    expect(() => {
      hoistDefinitions(structuredClone(roh) as Record<string, unknown>, 'Output')
      hoistDefinitions(structuredClone(roh) as Record<string, unknown>, 'Output')
    }).not.toThrow()
  })
})
