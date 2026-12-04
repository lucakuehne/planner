import { z } from 'zod'

/**
 * Einheitliche Fehlerantwort.
 *
 * Muss im OpenAPI-Vertrag stehen, sonst erzeugt openapi-typescript fuer den
 * Fehlerzweig `never` — und damit kollabiert im Frontend die gesamte
 * Rueckgabe auf `never`, sobald man auf `error` prueft.
 */
export const apiErrorSchema = z.object({
  statusCode: z.number(),
  message: z.union([z.string(), z.array(z.string())]),
  error: z.string().optional(),
  /** Fachlicher Code, etwa `SHOP_NAME_TAKEN` oder `DICTATION_DAILY_LIMIT`. */
  code: z.string().optional(),
  /** Feldbezogene Verstoesse aus der Zod-Pruefung. */
  errors: z
    .array(
      z.object({
        path: z.string(),
        code: z.string(),
        message: z.string(),
      }),
    )
    .optional(),
})

export type ApiErrorBody = z.infer<typeof apiErrorSchema>
