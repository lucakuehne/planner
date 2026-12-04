import { Injectable } from '@nestjs/common'
import {
  APP_TIMEZONE,
  localDateOf,
  type CapacityProfileDto,
  type CapacityProfileInput,
} from '@planner/shared'
import { DataSource } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { AccessScopeService } from '../common/access-scope.service'
import { CapacityProfile } from './capacity-profile.entity'
import { CapacitySlot } from './capacity-slot.entity'

/**
 * Das Kapazitätsprofil des Mandanten lesen und schreiben.
 *
 * Es gibt genau einen Geltungsbereich: die Tagesobergrenze des Mandanten.
 * Gelesen wird immer das **jüngste** Profil bis heute — `validFrom` hält die
 * spätere Historisierung offen, ohne dass heute schon jemand mit Stichtagen
 * hantieren muss.
 *
 * Geschrieben wird eine ganze Woche auf einmal. Ein einzelner Wochentag hätte
 * keine sinnvolle Teilaktualisierung, und zwei halb geschriebene Wochen wären
 * schwerer zu erklären als eine ersetzte.
 */
@Injectable()
export class CapacityService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scopes: AccessScopeService,
  ) {}

  async getGlobal(ctx: AuthContext): Promise<CapacityProfileDto> {
    const scope = await this.scopes.forUser(ctx)
    return (await this.forWorkspace(scope.workspaceId)) ?? emptyDto()
  }

  async setGlobal(ctx: AuthContext, input: CapacityProfileInput): Promise<CapacityProfileDto> {
    const scope = await this.scopes.forUser(ctx)
    scope.assertCanWrite(scope.workspaceId)
    return this.replace(scope.workspaceId, input)
  }

  /**
   * Das gültige Profil eines Mandanten — `null`, wenn keines hinterlegt ist.
   * Trägt die Kalenderabfrage; dort heisst „kein Profil" „keine Obergrenze".
   */
  async forWorkspace(workspaceId: string): Promise<CapacityProfileDto | null> {
    const profile = await this.load(workspaceId)
    return profile ? toDto(profile) : null
  }

  private async load(workspaceId: string): Promise<CapacityProfile | null> {
    const today = todayLocal()
    const found = await this.dataSource.getRepository(CapacityProfile).find({
      where: { workspaceId },
      relations: { slots: true },
      order: { validFrom: 'DESC' },
    })
    return found.find((profile) => profile.validFrom <= today) ?? null
  }

  /**
   * Ersetzt das Profil dieses Stichtags vollständig.
   *
   * Ein leeres Array löscht es — „keine Obergrenze" ist ein gültiger Zustand
   * und muss erreichbar bleiben, sonst liesse sich eine einmal gesetzte
   * Warnung nie wieder abstellen.
   */
  private async replace(
    workspaceId: string,
    input: CapacityProfileInput,
  ): Promise<CapacityProfileDto> {
    const validFrom = todayLocal()

    await this.dataSource.transaction(async (manager) => {
      const profiles = manager.getRepository(CapacityProfile)
      await profiles.delete({ workspaceId, validFrom })

      if (input.slots.length === 0) return

      const profile = await profiles.save(profiles.create({ workspaceId, validFrom }))

      const slots = manager.getRepository(CapacitySlot)
      await slots.save(
        input.slots.map((slot) =>
          slots.create({
            workspaceId,
            profileId: profile.id,
            weekday: slot.weekday,
            minutes: slot.minutes,
          }),
        ),
      )
    })

    return (await this.forWorkspace(workspaceId)) ?? emptyDto()
  }
}

/**
 * Heute nach Ortszeit — wie der Kalender rechnet.
 *
 * Das UTC-Datum läge zwischen Mitternacht und zwei Uhr einen Tag zurück: ein
 * kurz nach Mitternacht gespeichertes Profil hätte den Stichtag von gestern.
 */
function todayLocal(): string {
  return localDateOf(new Date(), APP_TIMEZONE)
}

function toDto(profile: CapacityProfile): CapacityProfileDto {
  return {
    id: profile.id,
    validFrom: profile.validFrom,
    slots: [...(profile.slots ?? [])]
      .sort((a, b) => a.weekday - b.weekday)
      .map((slot) => ({ weekday: slot.weekday, minutes: slot.minutes })),
  }
}

/**
 * Ein Profil, das es nicht gibt, kommt als leeres zurück — nicht als 404.
 *
 * „Noch nichts hinterlegt" ist der Normalfall und kein Fehler; ein 404 zwänge
 * jede Oberfläche, ihn als Ausnahme zu behandeln.
 */
function emptyDto(): CapacityProfileDto {
  return {
    id: '',
    validFrom: todayLocal(),
    slots: [],
  }
}
