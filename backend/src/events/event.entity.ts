import {
  EVENT_STATUSES,
  type CompletenessField,
  type EventStatus,
  type PlainDate,
} from '@planner/shared'
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, Unique, VersionColumn } from 'typeorm'
import { SoftDeletableEntity } from '../database/base.entity'
import { RecurrenceSeries } from '../recurrence/recurrence-series.entity'
import { User } from '../users/user.entity'
import { Workspace } from '../workspaces/workspace.entity'

/**
 * Ein Termin.
 *
 * Zwei Darstellungsformen, sauber getrennt: **zeitgebunden** über
 * `startsAt`/`endsAt`, **ganztägig** über echte Kalenderdaten
 * `startDate`/`endDate` (beide inklusiv). Ein Datenbank-Trigger leitet bei
 * ganztägigen Terminen `startsAt`/`endsAt` aus den Kalenderdaten ab, damit
 * Fensterabfragen einheitlich über Zeitstempel laufen können.
 *
 * Ganztägig wird bewusst **nicht** als Zeitstempel um Mitternacht abgebildet:
 * nur echte Kalenderdaten überleben einen späteren Zeitzonenwechsel
 * off-by-one-frei.
 */
@Entity('events')
@Unique('ux_events_workspace_id_id', ['workspaceId', 'id'])
@Index('ix_events_window', { synchronize: false })
@Index('ix_events_pending_follow_up', { synchronize: false })
@Index('ix_events_search', { synchronize: false })
@Check(
  'ck_events_status',
  `event_status IN ('PROVISIONAL', 'PLANNED', 'COMPLETED', 'NOT_COMPLETED')`,
)
@Check('ck_events_title_length', `length(btrim(title)) BETWEEN 1 AND 500`)
@Check('ck_events_time_order', `ends_at >= starts_at`)
@Check(
  'ck_events_travel',
  `travel_before_minutes BETWEEN 0 AND 1440 AND travel_after_minutes BETWEEN 0 AND 1440`,
)
@Check('ck_events_all_day_dates', `is_all_day = (start_date IS NOT NULL)`)
@Check('ck_events_series_pair', `(series_id IS NULL) = (series_occurrence_start IS NULL)`)
@Index('ux_events_series_occurrence', { synchronize: false })
@Check(
  'ck_events_all_day_range',
  `start_date IS NULL OR end_date IS NULL OR end_date >= start_date`,
)
export class Event extends SoftDeletableEntity {
  @Column({ type: 'uuid' })
  workspaceId: string

  @Column({ type: 'text' })
  title: string

  @Column({ type: 'text', nullable: true })
  descriptionMd: string | null

  /** Immer der angezeigte Text: mit `placeId` der Name des Orts, sonst ein freier Ort. */
  @Column({ type: 'text', nullable: true })
  location: string | null

  /**
   * Der Ort aus der Ortsliste (Entwurf Orte, 5.3). Der mandantensichere
   * Fremdschlüssel mit `SET NULL (place_id)` steht nur in der Migration
   * `1788660000000-EventPlace` (TypeORM kann die Spaltenliste nicht).
   */
  @Column({ type: 'uuid', nullable: true })
  placeId: string | null

  /** «Kein Ort · nicht mehr fragen» (Vervollständigen); CHECK in der Migration. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  notNeeded: CompletenessField[]

  @Column({ type: 'timestamptz' })
  startsAt: Date

  @Column({ type: 'timestamptz' })
  endsAt: Date

  @Column({ type: 'boolean', default: false })
  isAllDay: boolean

  /** Nur bei ganztägigen Terminen. Inklusiv. */
  @Column({ type: 'date', nullable: true })
  startDate: PlainDate | null

  /** Nur bei ganztägigen Terminen. **Inklusiv** — der letzte Tag gehört dazu. */
  @Column({ type: 'date', nullable: true })
  endDate: PlainDate | null

  /** Anfahrt. Blockiert im Kalender mit und zählt in die Auslastung. */
  @Column({ type: 'integer', default: 0 })
  travelBeforeMinutes: number

  @Column({ type: 'integer', default: 0 })
  travelAfterMinutes: number

  /**
   * Lebenszyklus: Provisorisch → Geplant → Durchgeführt, „Nicht durchgeführt"
   * als Abbruch. Übergänge sind absichtlich nicht erzwungen — ein Termin muss
   * direkt als durchgeführt nacherfassbar sein.
   */
  @Column({ type: 'text', default: 'PLANNED', enum: EVENT_STATUSES })
  eventStatus: EventStatus

  /** Wann der Endzustand gesetzt wurde. Für Auswertungen. */
  @Column({ type: 'timestamptz', nullable: true })
  statusSetAt: Date | null

  /** Ganztägige Abwesenheit: setzt die Tageskapazität auf 0 (ab Stufe 2). */
  @Column({ type: 'boolean', default: false })
  blocksCapacity: boolean

  /**
   * Belegt der Termin Zeit? `false` («belegt keine Zeit», etwa ein
   * Lieferfenster) zählt nicht zur Auslastung; Überschneidungen zeigt der
   * Kalender trotzdem.
   */
  @Column({ type: 'boolean', default: true })
  busy: boolean

  @Column({ type: 'uuid', nullable: true })
  assigneeUserId: string | null

  /**
   * Die Serie, von der dieser Termin abweicht — die **Ausweichzeile**.
   *
   * `null` bei einem Einzeltermin. Eine unveränderte Serieninstanz hat gar
   * keine Zeile: sie wird beim Lesen aus der Regel gerechnet. Erst wer eine
   * Instanz verschiebt oder ändert, bekommt hier einen Eintrag.
   */
  @Column({ type: 'uuid', nullable: true })
  seriesId: string | null

  /**
   * Der **ursprüngliche** Beginn des ersetzten Vorkommens.
   *
   * Der Schlüssel der Instanz, nicht ihre neue Zeit — sonst brächte die Regel
   * das verschobene Vorkommen ein zweites Mal hervor.
   */
  @Column({ type: 'timestamptz', nullable: true })
  seriesOccurrenceStart: Date | null

  // Vorgabe 1 auch in der Datenbank: sonst ist jedes rohe SQL-Insert
  // (Migration, Datenkorrektur, Testskript) eine Stolperfalle.
  @VersionColumn({ default: 1 })
  version: number

  @Column({
    type: 'tsvector',
    select: false,
    insert: false,
    update: false,
    generatedType: 'STORED',
    asExpression: `to_tsvector('german_unaccent'::regconfig, ((((COALESCE(title, ''::text) || ' '::text) || COALESCE(location, ''::text)) || ' '::text) || COALESCE(description_md, ''::text)))`,
  })
  searchTsv: string

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'assignee_user_id' })
  assignee: User | null

  /**
   * `RESTRICT` mit Absicht: eine Serie darf erst verschwinden, wenn ihre
   * Ausweichzeilen aus ihr gelöst sind. So erzwingt die Datenbank die
   * Reihenfolge beim Löschen einer ganzen Serie, statt sie dem Servicecode
   * anzuvertrauen.
   */
  @ManyToOne(() => RecurrenceSeries, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'series_id', referencedColumnName: 'id' },
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
  ])
  series: RecurrenceSeries | null

  /**
   * Mandantenbindung.
   *
   * Als Beziehung deklariert und nicht nur als Spalte, damit TypeORM den
   * Fremdschluessel kennt - sonst wuerde ein spaeteres `migration:generate`
   * eine Migration erzeugen, die ihn entfernt.
   */
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace: Workspace
}
