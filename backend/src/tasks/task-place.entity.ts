import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm'
import { Shop } from '../procurement/shop.entity'
import { Workspace } from '../workspaces/workspace.entity'
import { Task } from './task.entity'

/**
 * Ein möglicher Ort einer Aufgabe (`docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * Paket O2, 5.2).
 *
 * «Auto waschen» bei der Waschstrasse Hinwil **oder** Wetzikon: keiner, einer
 * oder mehrere Orte, ohne Rangfolge. Ein Ort macht keinen Termin und keinen
 * Einkaufsgang — der Gang-Ort bleibt `tasks.shop_id` (E3).
 *
 * Ein Ort im Papierkorb bleibt verknüpft (grau im DTO, zählt als vorhanden,
 * E12); erst das endgültige Löschen des Orts oder der Aufgabe entfernt die
 * Zeile (CASCADE). Geschrieben wird mit rohem SQL im `TasksService`.
 */
@Entity('task_places')
@Index('ix_task_places_shop', ['workspaceId', 'shopId'])
export class TaskPlace {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_task_places' })
  taskId: string

  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_task_places' })
  shopId: string

  @Column({ type: 'uuid' })
  workspaceId: string

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date

  /** Mandantensicher zusammengesetzt. Nie Relationsobjekte zuweisen — nur die Spalten. */
  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'task_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  task: Task

  @ManyToOne(() => Shop, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'shop_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  shop: Shop

  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
