import { BadRequestException, type PipeTransform } from '@nestjs/common'
import { z } from 'zod'
import { hoistDefinitions } from '../openapi/hoist'

/**
 * Zod als einzige Wahrheit fuer Validierung UND OpenAPI-Vertrag.
 *
 * Der Plan verlangt, dass Schemas in `@planner/shared` liegen und von Backend
 * und Frontend geteilt werden. Parallel gepflegte class-validator-DTOs waeren
 * eine zweite Wahrheit, die garantiert auseinanderdriftet — deshalb erzeugen
 * wir die DTO-Klassen hier aus dem Zod-Schema.
 */

export interface ZodDtoClass<TOut = unknown, TIn = unknown> {
  new (): TOut
  /** Das zugrundeliegende Schema, von der Pipe und vom OpenAPI-Aufbau gelesen. */
  zodSchema: z.ZodType<TOut, TIn>
  /** JSON-Schema fuer die OpenAPI-Beschreibung. */
  openApiSchema(): Record<string, unknown>
}

/**
 * Erzeugt eine Klasse, die NestJS als DTO-Typ verwenden kann.
 *
 * Der Rueckgabewert ist absichtlich eine Klasse und kein reines Schema:
 * NestJS liest den Parametertyp per `emitDecoratorMetadata` aus, und dafuer
 * braucht es einen Laufzeit-Konstruktor.
 */
export function createZodDto<TOut, TIn>(schema: z.ZodType<TOut, TIn>): ZodDtoClass<TOut, TIn> {
  class Dto {
    static zodSchema = schema

    static openApiSchema(): Record<string, unknown> {
      return hoistDefinitions(
        z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input' }) as Record<string, unknown>,
        'Input',
      )
    }
  }

  return Dto as unknown as ZodDtoClass<TOut, TIn>
}

function isZodDto(value: unknown): value is ZodDtoClass {
  return typeof value === 'function' && 'zodSchema' in value
}

/**
 * Validiert Eingaben gegen das Zod-Schema des DTO-Typs.
 *
 * Ist der Parametertyp kein Zod-DTO (z.B. `string` bei einem Pfadparameter),
 * wird der Wert unveraendert durchgelassen — die Pipe kann so global
 * registriert werden.
 */
export class ZodValidationPipe implements PipeTransform {
  transform(value: unknown, metadata: { metatype?: unknown }): unknown {
    const metatype = metadata.metatype
    if (!isZodDto(metatype)) return value

    return validateWith(metatype.zodSchema, value)
  }
}

/**
 * Validiert gegen ein ausdrücklich genanntes Schema.
 *
 * Für Rümpfe, deren Schema eine **Vereinigung** ist: aus einer Vereinigung
 * lässt sich keine DTO-Klasse ableiten (`class X extends …` verlangt einen
 * Objekttyp), also fehlt der globalen Pipe der Laufzeittyp, an dem sie das
 * Schema findet. Der Parameter nennt es dann selbst.
 */
export class ZodSchemaPipe<TOut> implements PipeTransform {
  constructor(private readonly schema: z.ZodType<TOut>) {}

  transform(value: unknown): TOut {
    return validateWith(this.schema, value)
  }
}

function validateWith<TOut>(schema: z.ZodType<TOut>, value: unknown): TOut {
  let result: ReturnType<typeof schema.safeParse>
  try {
    result = schema.safeParse(value)
  } catch (error) {
    // Rekursive Schemata (der Bedingungsbaum) prüfen die Tiefe erst nach dem
    // Einlesen. Ein absichtlich tausendfach verschachtelter Rumpf sprengt
    // davor den Stapel — das ist ungültige Eingabe, kein Serverfehler.
    if (error instanceof RangeError) {
      throw new BadRequestException({
        message: 'Die übermittelten Daten sind zu tief verschachtelt.',
        errors: [{ path: '', code: 'too_deep', message: 'Zu tief verschachtelt.' }],
      })
    }
    throw error
  }
  if (result.success) return result.data

  throw new BadRequestException({
    message: 'Die übermittelten Daten sind ungültig.',
    errors: result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      code: issue.code,
      message: issue.message,
    })),
  })
}
