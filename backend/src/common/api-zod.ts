import { applyDecorators } from '@nestjs/common'
import { ApiBody, ApiResponse } from '@nestjs/swagger'
import { z } from 'zod'
import { hoistDefinitions } from '../openapi/hoist'
import type { ZodDtoClass } from './zod-dto'

/**
 * Beschreibt den Anfragekörper im OpenAPI-Dokument.
 *
 * Notwendig, weil Zod-DTOs keine @ApiProperty-Dekoratoren tragen: ohne diese
 * Annotation stünde im Vertrag ein leeres Objekt, und der daraus erzeugte
 * Frontend-Client wäre untypisiert.
 */
export function ApiZodBody<TOut, TIn>(dto: ZodDtoClass<TOut, TIn>): MethodDecorator {
  return applyDecorators(ApiBody({ schema: dto.openApiSchema() as never, required: true }))
}

/**
 * Beschreibt die Antwort im OpenAPI-Dokument.
 *
 * Ohne diese Annotation erzeugt openapi-typescript ein `content?: never` —
 * das Frontend bekäme also `unknown` zurück, und eine Änderung am Backend
 * würde den Frontend-Build nicht mehr brechen. Genau das soll der generierte
 * Vertrag aber leisten.
 */
export function ApiZodResponse(
  schema: z.ZodType,
  options: { status?: number; description?: string; isArray?: boolean } = {},
): MethodDecorator {
  const jsonSchema = hoistDefinitions(
    z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'output' }) as Record<string, unknown>,
    'Output',
  )

  return applyDecorators(
    ApiResponse({
      status: options.status ?? 200,
      description: options.description,
      schema: (options.isArray ? { type: 'array', items: jsonSchema } : jsonSchema) as never,
    }),
  )
}

/** Antwort ohne Inhalt (204). */
export function ApiNoContent(description?: string): MethodDecorator {
  return applyDecorators(ApiResponse({ status: 204, description }))
}
