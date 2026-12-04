import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common'
import { isInstanceKey } from '@planner/shared'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Die Kennung eines Termins: eine UUID **oder** ein Instanzschlüssel.
 *
 * Ein `ParseUUIDPipe` an dieser Stelle wäre die Sollbruchstelle der ganzen
 * Stufe: `…@2026-10-12T07:00:00.000Z` ist keine UUID, und ohne diese Prüfung
 * käme der Schlüssel roh bis in die Datenbank, wo PostgreSQL ihn mit `22P02`
 * abweist — ein 500er für eine völlig gültige Anfrage.
 */
@Injectable()
export class ParseEventIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (UUID.test(value) || isInstanceKey(value)) return value
    throw new BadRequestException('Das ist keine gültige Termin-Kennung.')
  }
}
