import { Injectable, Logger } from '@nestjs/common'
import type { StatusCategory } from '@planner/shared'
import type { EntityManager } from 'typeorm'
import { StatusSet } from '../status-sets/status-set.entity'
import { Status } from '../status-sets/status.entity'
import { UserSettings } from '../users/user-settings.entity'
import { SORT_ORDER_START } from '../common/sort-order'

/** Das Status-Set, mit dem jeder neue Mandant startet — es gilt für alle seine Aufgaben. */
const DEFAULT_STATUSES: ReadonlyArray<{
  name: string
  color: string
  category: StatusCategory
}> = [
  { name: 'Offen', color: '#94A3B8', category: 'OPEN' },
  { name: 'In Arbeit', color: '#3B82F6', category: 'ACTIVE' },
  { name: 'Blockiert', color: '#F59E0B', category: 'BLOCKED' },
  { name: 'Erledigt', color: '#22C55E', category: 'DONE' },
  { name: 'Abgebrochen', color: '#6B7280', category: 'CANCELLED' },
]

const DEFAULT_STATUS_SET_NAME = 'Standard'

/**
 * Richtet einen frisch angelegten Mandanten ein.
 *
 * Ohne Status-Set wäre die Anwendung nach der Anmeldung unbenutzbar: eine
 * Aufgabe braucht zwingend einen Status. Deshalb entsteht es in **derselben
 * Transaktion** wie der Benutzer — ein halb eingerichteter Mandant soll gar
 * nicht erst existieren können.
 */
@Injectable()
export class WorkspaceBootstrapService {
  private readonly logger = new Logger(WorkspaceBootstrapService.name)

  async seed(
    manager: EntityManager,
    params: { workspaceId: string; ownerUserId: string },
  ): Promise<{ statusSetId: string }> {
    const { workspaceId, ownerUserId } = params

    const statusSetRepo = manager.getRepository(StatusSet)
    const statusSet = await statusSetRepo.save(
      statusSetRepo.create({
        workspaceId,
        name: DEFAULT_STATUS_SET_NAME,
        isDefault: true,
      }),
    )

    const statusRepo = manager.getRepository(Status)
    await statusRepo.insert(
      DEFAULT_STATUSES.map((status, index) =>
        statusRepo.create({
          workspaceId,
          statusSetId: statusSet.id,
          name: status.name,
          color: status.color,
          category: status.category,
          sortOrder: String((index + 1) * SORT_ORDER_START),
        }),
      ),
    )

    const settingsRepo = manager.getRepository(UserSettings)
    await settingsRepo.insert(settingsRepo.create({ userId: ownerUserId }))

    this.logger.log(`Mandant ${workspaceId} eingerichtet`)
    return { statusSetId: statusSet.id }
  }
}
