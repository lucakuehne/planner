import { Injectable } from '@nestjs/common'
import type { UpdateUserSettingsRequest, UserSettingsDto } from '@planner/shared'
import { DataSource } from 'typeorm'
import type { AuthContext } from '../auth/auth-context'
import { UserSettings } from '../users/user-settings.entity'

/**
 * Persönliche Einstellungen — genau eine Zeile je Benutzer.
 *
 * Die Zeile entsteht mit dem Arbeitsbereich. Fehlt sie trotzdem (ein Benutzer
 * aus der Zeit vor der Tabelle, ein abgebrochenes Einrichten), entsteht sie
 * hier mit den Vorgaben, statt dass die Seite mit einem Fehler endet.
 */
@Injectable()
export class SettingsService {
  constructor(private readonly dataSource: DataSource) {}

  async get(ctx: AuthContext): Promise<UserSettingsDto> {
    return toDto(await this.load(ctx.userId))
  }

  async update(ctx: AuthContext, request: UpdateUserSettingsRequest): Promise<UserSettingsDto> {
    await this.load(ctx.userId)
    const patch = Object.fromEntries(
      Object.entries(request).filter(([, value]) => value !== undefined),
    ) as Partial<UserSettings>
    if (Object.keys(patch).length > 0) {
      await this.dataSource.getRepository(UserSettings).update({ userId: ctx.userId }, patch)
    }
    return this.get(ctx)
  }

  private async load(userId: string): Promise<UserSettings> {
    const repo = this.dataSource.getRepository(UserSettings)
    const existing = await repo.findOne({ where: { userId } })
    if (existing) return existing
    await repo.createQueryBuilder().insert().values({ userId }).orIgnore().execute()
    return repo.findOneByOrFail({ userId })
  }
}

function toDto(row: UserSettings): UserSettingsDto {
  return {
    startView: row.startView,
    briefingEnabled: row.briefingEnabled,
    briefingHour: row.briefingHour,
    stepReadyEnabled: row.stepReadyEnabled,
    showCompleted: row.showCompleted,
    calendarSnapMinutes: row.calendarSnapMinutes as UserSettingsDto['calendarSnapMinutes'],
    dictationSamplesEnabled: row.dictationSamplesEnabled,
    dictationSampleDays: row.dictationSampleDays,
  }
}
