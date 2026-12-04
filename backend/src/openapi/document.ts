import type { INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger'
import { apiErrorSchema } from '@planner/shared'
import { z } from 'zod'
import { hoistedSchemas } from './hoist'

/** Fehlerantworten, die praktisch jeder Endpunkt liefern kann. */
const COMMON_ERRORS: Record<string, string> = {
  '400': 'Ungültige Eingabe',
  '401': 'Nicht angemeldet',
  '403': 'Nicht erlaubt',
  '500': 'Serverfehler',
}

/** Zusätzlich nur dort, wo ein Konflikt fachlich möglich ist. */
const CONFLICT_DESCRIPTION = 'Konflikt mit dem bestehenden Datenbestand'

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

/**
 * Erzeugt die OpenAPI-Beschreibung.
 *
 * Dieselbe Funktion bedient die Oberfläche unter /api/docs und den Emitter
 * für `pnpm api:generate` — sonst könnte der generierte Frontend-Client von
 * der tatsächlich ausgelieferten Beschreibung abweichen.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Planner API')
    .setDescription(
      'Persönliche Planungsanwendung: Aufgaben und Termine als gleichwertige, ' +
        'miteinander verzahnte Objekte.',
    )
    .setVersion('0.0.0')
    .addCookieAuth('planner_at', { type: 'apiKey', in: 'cookie', name: 'planner_at' })
    .addTag('System')
    .addTag('Anmeldung')
    .build()

  const document = SwaggerModule.createDocument(app, config, { deepScanRoutes: true })
  return withHoistedDefinitions(withCommonErrorResponses(document))
}

/**
 * Trägt die Teilschemata rekursiver Verträge in `components.schemas` ein.
 *
 * Gesammelt werden sie beim Beschreiben der einzelnen Endpunkte (siehe
 * `openapi/hoist.ts`); hier landen sie dort, wohin die umgeschriebenen
 * Verweise zeigen.
 */
function withHoistedDefinitions(document: OpenAPIObject): OpenAPIObject {
  document.components ??= {}
  document.components.schemas ??= {}
  Object.assign(document.components.schemas, hoistedSchemas())
  return document
}

/**
 * Trägt die Fehlerantworten an jedem Endpunkt nach.
 *
 * Ohne einen typisierten Fehlerzweig erzeugt openapi-typescript `error?: never`.
 * Eine Prüfung wie `if (error) ...` verengt die Rückgabe dann auf `never`, und
 * das Frontend kommt an `response`/`data` gar nicht mehr heran. An jedem
 * Endpunkt einzeln zu annotieren wäre Fleissarbeit, die früher oder später
 * irgendwo vergessen wird — deshalb hier zentral.
 */
function withCommonErrorResponses(document: OpenAPIObject): OpenAPIObject {
  const errorSchema = z.toJSONSchema(apiErrorSchema, { target: 'openapi-3.0', io: 'output' })

  document.components ??= {}
  document.components.schemas ??= {}
  document.components.schemas.ApiError = errorSchema as never

  const errorContent = {
    content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
  }

  for (const pathItem of Object.values(document.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method]
      if (!operation) continue

      operation.responses ??= {}
      for (const [status, description] of Object.entries(COMMON_ERRORS)) {
        operation.responses[status] ??= { description, ...errorContent }
      }
      // 409 nur, wo der Endpunkt selbst einen Konflikt melden kann.
      if (method === 'post') {
        operation.responses['409'] ??= { description: CONFLICT_DESCRIPTION, ...errorContent }
      }
    }
  }

  return document
}
