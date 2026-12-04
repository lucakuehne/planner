import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common'

/** Wer stellt die Anfrage, und in welchem Arbeitsbereich. */
export interface AuthContext {
  userId: string
  workspaceId: string
}

export const IS_PUBLIC_KEY = 'planner:isPublic'

/**
 * Markiert eine Route als ohne Anmeldung erreichbar.
 *
 * Der Wächter ist global registriert, damit eine neue Route standardmässig
 * geschützt ist. Ein Endpunkt oeffentlich zu machen ist so eine bewusste
 * Handlung — und nicht das Ergebnis eines vergessenen Dekorators.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true)

/** Liefert den Anfragekontext an einen Controller-Parameter. */
export const Auth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const request = ctx.switchToHttp().getRequest<{ authContext?: AuthContext }>()
  if (!request.authContext) {
    throw new Error(
      'Kein Anfragekontext vorhanden. Fehlt der AuthGuard oder ist die Route @Public()?',
    )
  }
  return request.authContext
})
