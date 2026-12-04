import { Global, Module } from '@nestjs/common'
import { AccessScopeService } from './access-scope.service'

/**
 * Querschnittsdienste.
 *
 * Global registriert, weil der Sichtbarkeitsbereich in praktisch jedem
 * Fachmodul gebraucht wird - ihn ueberall einzeln zu importieren waere reine
 * Zeremonie.
 */
@Global()
@Module({
  providers: [AccessScopeService],
  exports: [AccessScopeService],
})
export class CommonModule {}
