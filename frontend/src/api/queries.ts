import type {
  AcquireItemRequest,
  OrderItemsRequest,
  OrderItemsResultDto,
  CreateProcurementItemRequest,
  CreateReturnRequest,
  CreateShipmentRequest,
  CreateShopRequest,
  DeliveryWindowRequest,
  DictationCommitRequest,
  DictationCommitResponse,
  DictationDuplicatesRequest,
  DictationDuplicatesResponse,
  DictationTargetsRequest,
  DictationTargetsResponse,
  DictationUndoResponse,
  DictationParseRequest,
  DictationParseResponse,
  DictationSampleDetail,
  DictationSampleExport,
  DictationSampleList,
  DictationSampleRequest,
  DictationSampleUpdate,
  DictationStatusDto,
  DictationVoiceStatusDto,
  DictationVoiceTokenDto,
  DictationVoiceUsageRequest,
  ItemSuggestionDto,
  MarkShipmentReadyRequest,
  MergeShipmentRequest,
  PlanErrandRequest,
  PlanShopTripRequest,
  ProcurementItemDto,
  ProcurementItemFilter,
  ProcurementItemListDto,
  ProcurementItemWriteResultDto,
  SetShipmentDoneRequest,
  ShipmentActionResultDto,
  ShipmentDto,
  ShipmentFilter,
  ShipmentPageDto,
  ShopDto,
  ShopModeDto,
  SplitShipmentRequest,
  TrashPath,
  UpdateProcurementItemRequest,
  UpdateShipmentRequest,
  UpdateShopRequest,
  CalendarWindowDto,
  CompletenessQueueDto,
  CompletenessSummaryDto,
  CapacityProfileDto,
  CapacitySlotDto,
  EventDto,
  EventFilter,
  EventPageDto,
  AutomationRuleDto,
  AutomationRunDto,
  AutomationRunPageDto,
  PendingConfirmationDto,
  PendingCountDto,
  RulePreviewDto,
  RulePreviewRequest,
  StatusSetDto,
  TagDto,
  TaskDto,
  TaskFilter,
  TaskPageDto,
  TemplateDto,
  TemplateFilter,
  TimeBlockDto,
  UndoResultDto,
  TodayDto,
  SeriesEditScope,
  NotificationDto,
  NotificationPageDto,
  UnreadCountDto,
  UpdateUserSettingsRequest,
  UserSettingsDto,
  WorkspaceDto,
  PlaceSearchResponseDto,
} from '@planner/shared'
import { VOICE_MIN_SECONDS } from '@planner/shared'
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/vue-query'
import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { api, ApiError, toApiError } from './client'
import { qk } from './queryKeys'
import { placeSearchWanted } from '@/lib/place-search'

/**
 * Abfragen und Mutationen an einer Stelle.
 *
 * Handgeschrieben statt generiert: der SSE-Client (Stufe 5) muss die
 * Query-Schlüssel gezielt entwerten können, und ein Generator würde dafür
 * eigene Schlüssel erzeugen, die man ohnehin wieder überschreiben müsste.
 */

function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error || result.data === undefined) {
    throw toApiError(result.response.status, result.error)
  }
  return result.data
}

// ── Mandant ──────────────────────────────────────────────────────────────────

/** Alle eigenen Mandanten — heute genau einer. */
export function useWorkspaces() {
  return useQuery({
    queryKey: qk.workspaces.list(),
    queryFn: async (): Promise<WorkspaceDto[]> => unwrap(await api.GET('/api/v1/workspaces')),
  })
}

/** Der Mandant der Sitzung — Name für die Seitenleiste, Rolle für Schreibrechte. */
export function useCurrentWorkspace() {
  return useQuery({
    queryKey: qk.workspaces.current(),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<WorkspaceDto> => unwrap(await api.GET('/api/v1/workspaces/current')),
  })
}

export function useRenameWorkspace() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (name: string): Promise<WorkspaceDto> =>
      unwrap(await api.PATCH('/api/v1/workspaces/current', { body: { name } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.workspaces.all }),
  })
}

// ── Status-Set und Tags ──────────────────────────────────────────────────────

/** Das eine Status-Set des Mandanten — es gilt für alle Aufgaben. */
export function useStatusSet() {
  return useQuery({
    queryKey: qk.statusSet.current(),
    // Das Set ändert sich selten; das erspart bei jedem Dialog eine Abfrage.
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<StatusSetDto> => unwrap(await api.GET('/api/v1/status-set')),
  })
}

/**
 * `enabled = false`, wo die Tags nur angezeigt würden (`lib/features.ts`).
 * Die Abfrage selbst läuft trotzdem: das Diktat braucht die Tag-Liste
 * (`useDictation`), und der Cache-Schlüssel ist geteilt.
 */
export function useTags(enabled: boolean = true) {
  return useQuery({
    queryKey: qk.tags.all,
    enabled,
    queryFn: async (): Promise<TagDto[]> => unwrap(await api.GET('/api/v1/tags')),
  })
}

export function useCreateTag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: { name: string; color?: string }): Promise<TagDto> =>
      unwrap(await api.POST('/api/v1/tags', { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tags.all }),
  })
}

// ── Aufgaben ─────────────────────────────────────────────────────────────────

/**
 * `enabled` ist nicht Zierrat: Liste und Kalender liegen in derselben
 * Komponente nebeneinander, und ohne den Schalter liefe die gerade nicht
 * sichtbare Abfrage bei jedem Tastendruck im Suchfeld mit.
 */
export function useTasks(
  filter: MaybeRefOrGetter<TaskFilter>,
  enabled: MaybeRefOrGetter<boolean> = true,
) {
  return useQuery({
    queryKey: computed(() => qk.tasks.list(toValue(filter))),
    enabled: computed(() => toValue(enabled)),
    // Der Filter ist der Schluessel, und das Suchfeld schreibt bei jedem
    // Tastendruck. Ohne den vorherigen Stand waere `data` dazwischen jedes Mal
    // `undefined` — in der Liste ein Flackern, im Board verschwaenden Spalten
    // und Zaehler bei jedem Buchstaben.
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<TaskPageDto> =>
      unwrap(
        await api.GET('/api/v1/tasks', {
          params: { query: { filter: JSON.stringify(toValue(filter)) } },
        }),
      ),
  })
}

export function useTask(taskId: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => qk.tasks.detail(toValue(taskId) ?? '')),
    enabled: computed(() => Boolean(toValue(taskId))),
    queryFn: () => fetchTask(toValue(taskId)!),
  })
}

/** Einzelne Aufgaben, die in keiner geladenen Liste stehen; Gelöschtes fehlt einfach. */
export function useTasksById(ids: MaybeRefOrGetter<readonly string[]>) {
  return useQueries({
    queries: computed(() =>
      toValue(ids).map((id) => ({
        queryKey: qk.tasks.detail(id),
        queryFn: () => fetchTask(id),
      })),
    ),
    combine: (results) => ({
      items: results.flatMap((result) => result.data ?? []),
      isPending: results.some((result) => result.isPending),
    }),
  })
}

export async function fetchTask(id: string): Promise<TaskDto> {
  return unwrap(await api.GET('/api/v1/tasks/{id}', { params: { path: { id } } }))
}

/**
 * Entwertet alle Ansichten, die von Fachdaten abhaengen.
 *
 * Bewusst grob: eine geaenderte Aufgabe betrifft auch jedes Kalenderfenster,
 * die Tag-Verwendungszahlen und die Farben (ein neuer Tag färbt um).
 * Feiner zu entwerten hiesse, diese Abhaengigkeiten im Frontend nachzubilden.
 */
function invalidateEverything(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: qk.tasks.all })
  void queryClient.invalidateQueries({ queryKey: qk.events.all })
  void queryClient.invalidateQueries({ queryKey: qk.calendar.all })
  void queryClient.invalidateQueries({ queryKey: ['today'] })
  void queryClient.invalidateQueries({ queryKey: qk.tags.all })
  // Jedes Löschen füllt den Papierkorb, jedes Wiederherstellen leert ihn.
  void queryClient.invalidateQueries({ queryKey: qk.trash.all })
  // Auch das Status-Set: das Board bildet seine Spalten daraus und zeigte
  // sonst frische Karten neben veralteten Spalten — Karten ohne Spalte.
  void queryClient.invalidateQueries({ queryKey: qk.statusSet.all })
  // Abhaken und Wieder-Öffnen von Gängen, der Status eines Lieferfensters
  // und der Papierkorb ändern Sendungen und Artikel mit.
  void queryClient.invalidateQueries({ queryKey: qk.procurement.all })
  // Jede Änderung kann einen Eintrag vervollständigen (oder unvollständig machen).
  void queryClient.invalidateQueries({ queryKey: qk.completeness.all })
}

export function useCreateTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: Record<string, unknown>): Promise<TaskDto> =>
      unwrap(await api.POST('/api/v1/tasks', { body: body as never })),
    onSuccess: () => invalidateEverything(queryClient),
    onError: (error, body) => {
      // Die gewählte Vorlage gibt es nicht mehr: die Auswahl neu laden.
      if (body.templateId && error instanceof ApiError && error.status === 404) {
        void queryClient.invalidateQueries({ queryKey: qk.templates.all })
      }
    },
  })
}

export function useUpdateTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; body: Record<string, unknown> }): Promise<TaskDto> =>
      unwrap(
        await api.PATCH('/api/v1/tasks/{id}', {
          params: { path: { id: input.id } },
          body: input.body as never,
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useCompleteTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      actualDurationMinutes?: number | null
      completeSubtasks?: boolean
      overrideDependencyLock?: boolean
    }): Promise<TaskDto> => {
      const { id, ...body } = input
      return unwrap(
        await api.POST('/api/v1/tasks/{id}/complete', {
          params: { path: { id } },
          body: body as never,
        }),
      )
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useReopenTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<TaskDto> =>
      unwrap(await api.POST('/api/v1/tasks/{id}/reopen', { params: { path: { id } } })),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useDeleteTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/tasks/{id}', { params: { path: { id } } })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

// ── Termine ──────────────────────────────────────────────────────────────────

export function useCreateEvent() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: Record<string, unknown>): Promise<EventDto> =>
      unwrap(await api.POST('/api/v1/events', { body: body as never })),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

/**
 * `scope` entscheidet bei einer Serie, wen die Änderung trifft.
 *
 * Vorgabe ist `this` — die vorsichtigste Auslegung. Wer nichts angibt, ändert
 * einen einzelnen Termin und nicht versehentlich eine ganze Reihe.
 */
export function useUpdateEvent() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: Record<string, unknown>
      scope?: SeriesEditScope
    }): Promise<EventDto> =>
      unwrap(
        await api.PATCH('/api/v1/events/{id}', {
          params: { path: { id: input.id }, query: { scope: input.scope ?? 'this' } },
          body: input.body as never,
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useSetEventStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      status: string
      scope?: SeriesEditScope
    }): Promise<EventDto> =>
      unwrap(
        await api.POST('/api/v1/events/{id}/status', {
          params: { path: { id: input.id }, query: { scope: input.scope ?? 'this' } },
          body: { status: input.status } as never,
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useDeleteEvent() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; scope?: SeriesEditScope }): Promise<void> => {
      const result = await api.DELETE('/api/v1/events/{id}', {
        params: { path: { id: input.id }, query: { scope: input.scope ?? 'this' } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

/** Termine als Liste — die Gegenstueck-Abfrage zu `useTasks`. */
export function useEvents(
  filter: MaybeRefOrGetter<EventFilter>,
  enabled: MaybeRefOrGetter<boolean> = true,
) {
  return useQuery({
    queryKey: computed(() => [...qk.events.all, 'list', toValue(filter)]),
    enabled: computed(() => toValue(enabled)),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<EventPageDto> =>
      unwrap(
        await api.GET('/api/v1/events', {
          params: { query: { filter: JSON.stringify(toValue(filter)) } },
        }),
      ),
  })
}

// ── Kalender ─────────────────────────────────────────────────────────────────

export function useCalendarWindow(
  from: MaybeRefOrGetter<string>,
  to: MaybeRefOrGetter<string>,
  tagIds: MaybeRefOrGetter<string[] | undefined> = undefined,
) {
  return useQuery({
    queryKey: computed(() => [
      ...qk.calendar.window(toValue(from), toValue(to)),
      toValue(tagIds) ?? null,
    ]),
    // Beim Blaettern bleibt das alte Fenster stehen, bis das neue da ist —
    // sonst blinkt das ganze Raster bei jedem Klick auf „weiter".
    placeholderData: keepPreviousData,
    queryFn: () => fetchCalendarWindow(toValue(from), toValue(to), toValue(tagIds)),
  })
}

async function fetchCalendarWindow(
  from: string,
  to: string,
  tagIds: string[] | undefined,
): Promise<CalendarWindowDto> {
  return unwrap(
    await api.GET('/api/v1/calendar/window', {
      params: {
        query: { from, to, ...(tagIds?.length ? { tagIds: tagIds.join(',') } : {}) },
      },
    }),
  )
}

/**
 * Mehrere aufeinanderfolgende Kalenderfenster — für die Terminliste.
 *
 * Der Server liefert höchstens 100 Tage am Stück; «Weitere laden» hängt
 * deshalb ein weiteres Fenster an, statt eines immer weiter zu dehnen. Jedes
 * Fenster ist derselbe Cache-Eintrag wie im Kalender (gleicher Schlüssel,
 * gleiche Serien-Expansion auf dem Server), und die Live-Aktualisierung trifft
 * alle zugleich, weil sie `['calendar']` als Ganzes ungültig macht.
 */
export function useCalendarWindows(
  ranges: MaybeRefOrGetter<readonly { from: string; to: string }[]>,
  tagIds: MaybeRefOrGetter<string[] | undefined> = undefined,
) {
  return useQueries({
    queries: computed(() =>
      toValue(ranges).map(({ from, to }) => {
        const tags = toValue(tagIds)
        return {
          queryKey: [...qk.calendar.window(from, to), tags ?? null],
          queryFn: () => fetchCalendarWindow(from, to, tags),
        }
      }),
    ),
    combine: (results) => ({
      windows: results.map((result) => result.data as CalendarWindowDto | undefined),
      isPending: results.some((result) => result.isPending),
      isError: results.some((result) => result.isError),
      isFetching: results.some((result) => result.isFetching),
      /** «Erneut versuchen» nach einem Ladefehler. */
      refetch: () => Promise.all(results.map((result) => result.refetch())),
    }),
  })
}

export function useToday(date: MaybeRefOrGetter<string | undefined> = undefined) {
  return useQuery({
    queryKey: computed(() => ['today', toValue(date) ?? null]),
    queryFn: async (): Promise<TodayDto> =>
      unwrap(
        await api.GET('/api/v1/calendar/today', {
          params: { query: toValue(date) ? { date: toValue(date)! } : {} },
        }),
      ),
  })
}

// ── Unteraufgaben und Abhaengigkeiten ────────────────────────────────────────

export function useSubtasks(taskId: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => [...qk.tasks.detail(toValue(taskId) ?? ''), 'subtasks']),
    enabled: computed(() => Boolean(toValue(taskId))),
    queryFn: () => fetchSubtasks(toValue(taskId)!),
  })
}

export async function fetchSubtasks(taskId: string): Promise<TaskDto[]> {
  return unwrap(await api.GET('/api/v1/tasks/{id}/subtasks', { params: { path: { id: taskId } } }))
}

export function useAddDependency() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; blockedByTaskId: string }): Promise<TaskDto> =>
      unwrap(
        await api.POST('/api/v1/tasks/{id}/dependencies', {
          params: { path: { id: input.id } },
          body: { blockedByTaskId: input.blockedByTaskId },
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

/** Die Wartezeit nach einem Vorgänger setzen oder (`null`) aufheben. */
export function useUpdateDependency() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      blockedByTaskId: string
      waitMinutes: number | null
    }): Promise<TaskDto> =>
      unwrap(
        await api.PATCH('/api/v1/tasks/{id}/dependencies/{blockedByTaskId}', {
          params: { path: { id: input.id, blockedByTaskId: input.blockedByTaskId } },
          body: { waitMinutes: input.waitMinutes },
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useRemoveDependency() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; blockedByTaskId: string }): Promise<void> => {
      const result = await api.DELETE('/api/v1/tasks/{id}/dependencies/{blockedByTaskId}', {
        params: { path: { id: input.id, blockedByTaskId: input.blockedByTaskId } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useUpdateTag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: { name?: string; color?: string }
    }): Promise<TagDto> =>
      unwrap(
        await api.PATCH('/api/v1/tags/{id}', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useDeleteTag() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/tags/{id}', { params: { path: { id } } })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

// ── Kommentare und Verlauf ───────────────────────────────────────────────────

/** `tasks` oder `events` — so, wie der Pfad es erwartet. */
export type CommentTarget = 'tasks' | 'events'

export function useComments(
  entityType: MaybeRefOrGetter<CommentTarget>,
  entityId: MaybeRefOrGetter<string | null>,
) {
  return useQuery({
    queryKey: computed(() => qk.comments.of(toValue(entityType), toValue(entityId) ?? '')),
    enabled: computed(() => Boolean(toValue(entityId))),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/{entityType}/{entityId}/comments', {
          params: { path: { entityType: toValue(entityType), entityId: toValue(entityId)! } },
        }),
      ),
  })
}

export function useActivity(
  entityType: MaybeRefOrGetter<CommentTarget>,
  entityId: MaybeRefOrGetter<string | null>,
) {
  return useQuery({
    queryKey: computed(() => qk.activity.of(toValue(entityType), toValue(entityId) ?? '')),
    enabled: computed(() => Boolean(toValue(entityId))),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/{entityType}/{entityId}/activity', {
          params: { path: { entityType: toValue(entityType), entityId: toValue(entityId)! } },
        }),
      ),
  })
}

/** Nach jeder Kommentaraenderung auch den Zaehler an der Entitaet erneuern. */
function invalidateComments(
  queryClient: ReturnType<typeof useQueryClient>,
  entityType: string,
  entityId: string,
) {
  void queryClient.invalidateQueries({ queryKey: qk.comments.of(entityType, entityId) })
  void queryClient.invalidateQueries({ queryKey: qk.activity.of(entityType, entityId) })
  invalidateEverything(queryClient)
}

export function useCreateComment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { entityType: CommentTarget; entityId: string; bodyMd: string }) =>
      unwrap(
        await api.POST('/api/v1/{entityType}/{entityId}/comments', {
          params: { path: { entityType: input.entityType, entityId: input.entityId } },
          body: { bodyMd: input.bodyMd },
        }),
      ),
    onSuccess: (_data, input) => invalidateComments(queryClient, input.entityType, input.entityId),
  })
}

export function useUpdateComment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      bodyMd: string
      entityType: CommentTarget
      entityId: string
    }) =>
      unwrap(
        await api.PATCH('/api/v1/comments/{id}', {
          params: { path: { id: input.id } },
          body: { bodyMd: input.bodyMd },
        }),
      ),
    onSuccess: (_data, input) => invalidateComments(queryClient, input.entityType, input.entityId),
  })
}

export function useDeleteComment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      entityType: CommentTarget
      entityId: string
    }): Promise<void> => {
      const result = await api.DELETE('/api/v1/comments/{id}', {
        params: { path: { id: input.id } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: (_data, input) => invalidateComments(queryClient, input.entityType, input.entityId),
  })
}

// ── Papierkorb ───────────────────────────────────────────────────────────────

/**
 * Der Papierkorb-Pfad eines Typs (`tasks`, `events`, `items`, `shipments`,
 * `shops`) — aus `TRASH_PATHS` in `shared`, also `(typeof TRASH_PATHS)[TrashEntityType]`.
 */
export type TrashTarget = TrashPath

export function useTrash() {
  return useQuery({
    queryKey: qk.trash.all,
    queryFn: async () => unwrap(await api.GET('/api/v1/trash')),
  })
}

export function useRestoreFromTrash() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { entityType: TrashTarget; entityId: string }) =>
      unwrap(
        await api.POST('/api/v1/trash/{entityType}/{entityId}/restore', {
          params: { path: { entityType: input.entityType, entityId: input.entityId } },
        }),
      ),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function usePurgeFromTrash() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { entityType: TrashTarget; entityId: string }): Promise<void> => {
      const result = await api.DELETE('/api/v1/trash/{entityType}/{entityId}', {
        params: { path: { entityType: input.entityType, entityId: input.entityId } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useEmptyTrash() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/trash/empty', {})),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

// ── Status-Set verwalten ─────────────────────────────────────────────────────

/**
 * Das ganze Set auf einmal — `PUT`.
 *
 * Status ohne Id kommen dazu, fehlende fallen weg; deren Aufgaben setzt der
 * Server auf einen Status derselben Kategorie.
 */
export function useSaveStatusSet() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: {
      name: string
      statuses: Array<{ id?: string; name: string; color: string; category: string }>
    }): Promise<StatusSetDto> =>
      unwrap(await api.PUT('/api/v1/status-set', { body: body as never })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.statusSet.all })
      invalidateEverything(queryClient)
    },
  })
}

// ── Zeitblöcke ───────────────────────────────────────────────────────────────

export function useCreateTimeBlock() {
  const queryClient = useQueryClient()
  return useMutation({
    // Entweder `taskId` oder `instanceKey` — der ausschliessende Bogen. Der
    // Vertrag weist beides und keines mit 400 ab.
    mutationFn: async (body: {
      taskId?: string
      instanceKey?: string
      startsAt: string
      endsAt: string
    }): Promise<TimeBlockDto> => unwrap(await api.POST('/api/v1/time-blocks', { body })),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

/** Verschieben und Grössenänderung sind dieselbe Operation. */
export function useUpdateTimeBlock() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      startsAt?: string
      endsAt?: string
    }): Promise<TimeBlockDto> => {
      const { id, ...body } = input
      return unwrap(await api.PATCH('/api/v1/time-blocks/{id}', { params: { path: { id } }, body }))
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

export function useDeleteTimeBlock() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/time-blocks/{id}', { params: { path: { id } } })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateEverything(queryClient),
  })
}

// ── Kapazität ────────────────────────────────────────────────────────────────

export function useGlobalCapacity() {
  return useQuery({
    queryKey: qk.capacity.global(),
    queryFn: async (): Promise<CapacityProfileDto> =>
      unwrap(await api.GET('/api/v1/capacity/global')),
  })
}

/**
 * Eine ganze Woche auf einmal — `PUT`, nicht `PATCH`.
 *
 * Ein einzelner Wochentag hätte keine sinnvolle Teilaktualisierung, und ein
 * leeres `slots` löscht das Profil: „keine Obergrenze" ist ein gültiger
 * Zustand und muss erreichbar bleiben.
 */
export function useSaveCapacity() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { slots: CapacitySlotDto[] }): Promise<CapacityProfileDto> =>
      unwrap(await api.PUT('/api/v1/capacity/global', { body: { slots: input.slots } })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.capacity.all })
      invalidateEverything(queryClient)
    },
  })
}

// ── Vorlagen ─────────────────────────────────────────────────────────────────

/** Vorlagen des Mandanten, wahlweise nach Art gefiltert. */
export function useTemplates(
  filter: MaybeRefOrGetter<TemplateFilter> = {},
  enabled: MaybeRefOrGetter<boolean> = true,
) {
  return useQuery({
    enabled: computed(() => toValue(enabled)),
    queryKey: computed(() => qk.templates.list(toValue(filter))),
    queryFn: async (): Promise<TemplateDto[]> => {
      const { entityType } = toValue(filter)
      return unwrap(
        await api.GET('/api/v1/templates', {
          params: {
            query: {
              ...(entityType ? { entityType } : {}),
            },
          },
        }),
      )
    },
  })
}

export type TemplateInput = {
  name: string
  description?: string | null
  entityType: 'TASK' | 'EVENT'
  payload: Record<string, unknown>
}

export function useCreateTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: TemplateInput): Promise<TemplateDto> =>
      unwrap(await api.POST('/api/v1/templates', { body: body as never })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.templates.all }),
  })
}

/** Auch die Aufgaben: Eine Aufgabe nennt ihre Vorlage mit Namen und Zahl der Schritte. */
function invalidateTemplates(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.invalidateQueries({ queryKey: qk.templates.all })
  void queryClient.invalidateQueries({ queryKey: qk.tasks.all })
}

export function useUpdateTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: Partial<Omit<TemplateInput, 'entityType'>>
    }): Promise<TemplateDto> =>
      unwrap(
        await api.PATCH('/api/v1/templates/{id}', {
          params: { path: { id: input.id } },
          body: input.body as never,
        }),
      ),
    onSuccess: () => invalidateTemplates(queryClient),
  })
}

export function useDeleteTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/templates/{id}', { params: { path: { id } } })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateTemplates(queryClient),
  })
}

/** Macht aus einer bestehenden Aufgabe oder einem Termin eine Vorlage. */
export function useTemplateFromEntity() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: {
      entityType: 'TASK' | 'EVENT'
      entityId: string
      name: string
      /** Diese Vorlage überschreiben statt eine neue anzulegen. */
      replaceTemplateId?: string
    }): Promise<TemplateDto> => unwrap(await api.POST('/api/v1/templates/from-entity', { body })),
    onSuccess: () => invalidateTemplates(queryClient),
  })
}

// ── Zu bestätigen ────────────────────────────────────────────────────────────

/** Die offenen Termin-Vorschläge der angemeldeten Person. */
export function usePendingList() {
  return useQuery({
    queryKey: [...qk.pending.all, 'list'],
    queryFn: async (): Promise<PendingConfirmationDto[]> =>
      unwrap(await api.GET('/api/v1/automation/pending')),
  })
}

/** Die Zahl für das Abzeichen — entwertet vom Live-Strom. */
export function usePendingCount() {
  return useQuery({
    queryKey: [...qk.pending.all, 'count'],
    queryFn: async (): Promise<PendingCountDto> =>
      unwrap(await api.GET('/api/v1/automation/pending/count')),
  })
}

export async function fetchPending(id: string): Promise<PendingConfirmationDto> {
  return unwrap(await api.GET('/api/v1/automation/pending/{id}', { params: { path: { id } } }))
}

/** „Nicht jetzt": der Vorschlag wartet wieder in der Liste. */
export function useReleasePending() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<PendingConfirmationDto> =>
      unwrap(
        await api.POST('/api/v1/automation/pending/{id}/release', { params: { path: { id } } }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.pending.all }),
  })
}

/** „Nie": der Vorschlag verschwindet. */
export function useDismissPending() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<PendingConfirmationDto> =>
      unwrap(
        await api.POST('/api/v1/automation/pending/{id}/dismiss', { params: { path: { id } } }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.pending.all }),
  })
}

// ── Protokoll der Automatisierung ────────────────────────────────────────────

export interface RunFilter {
  ruleId?: string
  cascadeId?: string
  entityId?: string
  status?: AutomationRunDto['status']
}

/** Das Protokoll, neueste zuerst, seitenweise über den Cursor. */
export function useRuns(filter: MaybeRefOrGetter<RunFilter>) {
  return useInfiniteQuery({
    queryKey: computed(() => [...qk.automation.all, 'runs', toValue(filter)]),
    initialPageParam: null as string | null,
    getNextPageParam: (page: AutomationRunPageDto) => page.nextCursor,
    queryFn: async ({ pageParam }): Promise<AutomationRunPageDto> =>
      unwrap(
        await api.GET('/api/v1/automation/runs', {
          params: {
            query: {
              ...toValue(filter),
              limit: '30',
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
  })
}

export async function fetchRun(id: string): Promise<AutomationRunDto> {
  return unwrap(await api.GET('/api/v1/automation/runs/{id}', { params: { path: { id } } }))
}

/**
 * Rückgängig. Ein Konflikt (409) ist hier kein Fehler, sondern eine Rückfrage:
 * er kommt als Ergebnis mit `status: 'CONFLICT'` zurück, damit die Oberfläche
 * die betroffenen Felder zeigen und „trotzdem" anbieten kann. Jedes andere 409
 * (etwa `SUCCESSOR_IN_USE`) ist ein Fehler mit eigener Meldung.
 */
export function undoConflictOf(status: number, body: unknown): UndoResultDto | null {
  const result = body as Partial<UndoResultDto> | null | undefined
  return status === 409 && result?.status === 'CONFLICT' ? (result as UndoResultDto) : null
}

export function useUndoRun() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      changeIds?: string[]
      force?: boolean
    }): Promise<UndoResultDto> => {
      const result = await api.POST('/api/v1/automation/runs/{id}/undo', {
        params: { path: { id: input.id } },
        body: {
          ...(input.changeIds ? { changeIds: input.changeIds } : {}),
          ...(input.force ? { force: true } : {}),
        },
      })
      return undoConflictOf(result.response.status, result.error) ?? unwrap(result)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.automation.all })
      invalidateEverything(queryClient)
    },
  })
}

// ── Regeln ──────────────────────────────────────────────────────────────────

export function useRules(filter: MaybeRefOrGetter<{ targetEntityId?: string }> = {}) {
  return useQuery({
    queryKey: computed(() => [...qk.automation.all, 'rules', toValue(filter)]),
    queryFn: async (): Promise<AutomationRuleDto[]> =>
      unwrap(await api.GET('/api/v1/automation/rules', { params: { query: toValue(filter) } })),
  })
}

export function useRule(id: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => [...qk.automation.all, 'rule', toValue(id)]),
    enabled: computed(() => Boolean(toValue(id))),
    queryFn: async (): Promise<AutomationRuleDto> =>
      unwrap(
        await api.GET('/api/v1/automation/rules/{id}', {
          params: { path: { id: toValue(id)! } },
        }),
      ),
  })
}

/** Anlegen oder ändern — je nachdem, ob es eine Id gibt. */
export function useSaveRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id?: string
      body: Record<string, unknown>
    }): Promise<AutomationRuleDto> =>
      input.id
        ? unwrap(
            await api.PATCH('/api/v1/automation/rules/{id}', {
              params: { path: { id: input.id } },
              body: input.body as never,
            }),
          )
        : unwrap(await api.POST('/api/v1/automation/rules', { body: input.body as never })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.automation.all })
      void queryClient.invalidateQueries({ queryKey: qk.templates.all })
    },
  })
}

export function useDeleteRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/automation/rules/{id}', {
        params: { path: { id } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.automation.all })
      void queryClient.invalidateQueries({ queryKey: qk.templates.all })
    },
  })
}

/** Die Live-Vorschau — ohne gespeicherte Regel, während des Bauens. */
export async function previewRule(request: RulePreviewRequest): Promise<RulePreviewDto> {
  return unwrap(await api.POST('/api/v1/automation/rules/preview', { body: request as never }))
}

// ── Einzelner Termin ─────────────────────────────────────────────────────────

/** Ein Termin über seine Adresse — Zeilen-Id oder Instanzschlüssel einer Serie. */
export function useEvent(eventId: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => qk.events.detail(toValue(eventId) ?? '')),
    enabled: computed(() => Boolean(toValue(eventId))),
    queryFn: async (): Promise<EventDto> =>
      unwrap(await api.GET('/api/v1/events/{id}', { params: { path: { id: toValue(eventId)! } } })),
  })
}

// ── Benachrichtigungen ───────────────────────────────────────────────────────

/** Das Zentrum, neueste zuerst, seitenweise über den Cursor. */
export function useNotifications(onlyUnread: MaybeRefOrGetter<boolean> = false) {
  return useInfiniteQuery({
    queryKey: computed(() => qk.notifications.list({ unread: toValue(onlyUnread) })),
    initialPageParam: null as string | null,
    getNextPageParam: (page: NotificationPageDto) => page.nextCursor,
    queryFn: async ({ pageParam }): Promise<NotificationPageDto> =>
      unwrap(
        await api.GET('/api/v1/notifications', {
          params: {
            query: {
              ...(toValue(onlyUnread) ? { unread: 'true' as const } : {}),
              limit: '30',
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
  })
}

export function useUnreadCount() {
  return useQuery({
    queryKey: qk.notifications.unread(),
    queryFn: async (): Promise<UnreadCountDto> =>
      unwrap(await api.GET('/api/v1/notifications/unread-count')),
  })
}

export async function fetchNotification(id: string): Promise<NotificationDto> {
  return unwrap(await api.GET('/api/v1/notifications/{id}', { params: { path: { id } } }))
}

export function useMarkRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<NotificationDto> =>
      unwrap(await api.POST('/api/v1/notifications/{id}/read', { params: { path: { id } } })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.notifications.all }),
  })
}

export function useMarkAllRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<{ marked: number }> =>
      unwrap(await api.POST('/api/v1/notifications/read-all')),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.notifications.all }),
  })
}

// ── Einstellungen ────────────────────────────────────────────────────────────

export function useSettings() {
  return useQuery({
    queryKey: qk.settings.all,
    queryFn: async (): Promise<UserSettingsDto> => unwrap(await api.GET('/api/v1/settings')),
  })
}

export function useUpdateSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: UpdateUserSettingsRequest): Promise<UserSettingsDto> =>
      unwrap(await api.PATCH('/api/v1/settings', { body })),
    onSuccess: (settings) => queryClient.setQueryData(qk.settings.all, settings),
  })
}

// ── Diktat ───────────────────────────────────────────────────────────────────
//
// Fehler kommen als `ApiError` mit `code` = `DICTATION_*`. Ein Netzfehler ist
// kein `ApiError` (die Oberfläche zeigt dann «Kein Empfang»).

/**
 * Die Mutationen des Diktats laufen immer, auch wenn der Browser «offline»
 * meldet. Mit der Vorgabe (`online`) hielte TanStack Query sie still an:
 * «Aufteilen» drehte endlos, statt «Kein Empfang» zu zeigen, und schickte
 * die Anfrage später ungefragt ab. Wann ein Text gesendet wird, entscheidet
 * seit Stufe 2 die Warteschlange des Diktats selbst (`lib/dictation-queue.ts`:
 * ohne Netz nichts, ausser «Jetzt versuchen»).
 */
export const DICTATION_NETWORK_MODE = 'always' as const

/** Eingerichtet? Modell, heute verbraucht, Tageslimit. */
export function useDictationStatus() {
  return useQuery({
    queryKey: qk.dictation.status(),
    staleTime: 30_000,
    queryFn: async (): Promise<DictationStatusDto> =>
      unwrap(await api.GET('/api/v1/capture/dictation/status')),
  })
}

// ── Diktat mit Mikrofon (Deepgram) ───────────────────────────────────────────

/**
 * Eingerichtet? Grenzen und heutiger Verbrauch (`docs/spec-diktat-stimme.md`,
 * 6.3). Unabhängig vom Aufteilen: das Mikrofon braucht keinen Claude-Schlüssel.
 */
export function useDictationVoiceStatus() {
  return useQuery({
    queryKey: qk.dictation.voiceStatus(),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    // Aufgebraucht: alle 5 Minuten nachfragen, damit der Knopf nach dem
    // Zürcher Tageswechsel auch ohne Fokuswechsel wieder frei wird.
    refetchInterval: (query) => {
      const status = query.state.data
      return status?.enabled && status.dailySeconds - status.usedSecondsToday < VOICE_MIN_SECONDS
        ? 5 * 60_000
        : false
    },
    queryFn: async (): Promise<DictationVoiceStatusDto> =>
      unwrap(await api.GET('/api/v1/capture/dictation/voice/status')),
  })
}

/**
 * Ein kurzlebiger Deepgram-Token samt Sitzung, erlaubter Dauer und
 * Stichwörtern; nur für den Verbindungsaufbau, nie zwischengespeichert.
 */
export async function fetchDictationVoiceToken(): Promise<DictationVoiceTokenDto> {
  return unwrap(await api.POST('/api/v1/capture/dictation/voice/token'))
}

/**
 * Die Tondauer einer beendeten Aufnahme melden. `keepalive` beim Verlassen
 * der Seite, damit die Meldung den Abbau überlebt (openapi-fetch reicht die
 * Option an `Request` weiter).
 */
export async function reportDictationVoiceUsage(
  body: DictationVoiceUsageRequest,
  options: { keepalive?: boolean } = {},
): Promise<void> {
  const result = await api.POST('/api/v1/capture/dictation/voice/usage', {
    body,
    keepalive: options.keepalive,
  })
  if (!result.response.ok) throw toApiError(result.response.status, result.error)
}

/**
 * Aufteilen. Dieselbe `parseId` holt ein schon gerechnetes Ergebnis ab.
 * `signal` bricht eine hängende Anfrage ab (Frist der Warteschlange).
 */
export function useParseDictation() {
  const queryClient = useQueryClient()
  return useMutation({
    networkMode: DICTATION_NETWORK_MODE,
    mutationFn: async ({
      body,
      signal,
    }: {
      body: DictationParseRequest
      signal?: AbortSignal
    }): Promise<DictationParseResponse> =>
      unwrap(
        await api.POST('/api/v1/capture/dictation/parse', {
          body: body as never,
          ...(signal ? { signal } : {}),
        }),
      ),
    // Auch nach einem Fehler: ein Lauf kann gezählt haben (`usedToday`).
    onSettled: () => queryClient.invalidateQueries({ queryKey: qk.dictation.all }),
  })
}

/** Karten auf gleiche bestehende Einträge prüfen; ohne KI, ohne Tageslimit. */
export function useCheckDictationDuplicates() {
  return useMutation({
    networkMode: DICTATION_NETWORK_MODE,
    mutationFn: async (body: DictationDuplicatesRequest): Promise<DictationDuplicatesResponse> =>
      unwrap(await api.POST('/api/v1/capture/dictation/duplicates', { body: body as never })),
  })
}

/**
 * Änderungskarten neu prüfen (`docs/spec-diktat-aendern.md`, 9.2): frische
 * Kandidaten samt «vorher»; ohne Claude und ohne Tageslimit.
 */
export function useCheckDictationTargets() {
  return useMutation({
    networkMode: DICTATION_NETWORK_MODE,
    mutationFn: async (body: DictationTargetsRequest): Promise<DictationTargetsResponse> =>
      unwrap(await api.POST('/api/v1/capture/dictation/targets', { body: body as never })),
  })
}

/** Übernommene Änderungen zurücknehmen (nur Änderungen, 24 Stunden). */
export function useUndoDictation() {
  const queryClient = useQueryClient()
  return useMutation({
    networkMode: DICTATION_NETWORK_MODE,
    mutationFn: async (body: { entryIds: string[] }): Promise<DictationUndoResponse> =>
      unwrap(await api.POST('/api/v1/capture/dictation/undo', { body: body as never })),
    onSuccess: () => invalidateEverything(queryClient),
  })
}

/** Angehakte Karten übernehmen; Ergebnis pro Eintrag (CREATED, RELISTED, FAILED). */
export function useCommitDictation() {
  const queryClient = useQueryClient()
  return useMutation({
    networkMode: DICTATION_NETWORK_MODE,
    mutationFn: async (body: DictationCommitRequest): Promise<DictationCommitResponse> =>
      unwrap(await api.POST('/api/v1/capture/dictation/commit', { body: body as never })),
    // Auch neue Läden: invalidateEverything entwertet Besorgen mit.
    onSuccess: () => invalidateEverything(queryClient),
  })
}

// ── Aufbewahrte Diktate ──────────────────────────────────────────────────────

/** Ein abgeschlossenes Diktat melden; ob es gespeichert wird, entscheidet der Server. */
export async function sendDictationSample(body: DictationSampleRequest): Promise<void> {
  const result = await api.POST('/api/v1/capture/dictation/samples', { body: body as never })
  if (!result.response.ok) throw toApiError(result.response.status, result.error)
}

/** Die eigenen aufbewahrten Diktate, seitenweise («Mehr anzeigen»). */
export function useDictationSampleList() {
  return useInfiniteQuery({
    queryKey: qk.dictation.samples(),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<DictationSampleList> =>
      unwrap(
        await api.GET('/api/v1/capture/dictation/samples', {
          params: { query: { offset: pageParam } },
        }),
      ),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return last.items.length > 0 && loaded < last.total ? loaded : undefined
    },
  })
}

export function useDictationSample(id: string) {
  return useQuery({
    queryKey: qk.dictation.sample(id),
    queryFn: async (): Promise<DictationSampleDetail> =>
      unwrap(await api.GET('/api/v1/capture/dictation/samples/{id}', { params: { path: { id } } })),
  })
}

export function useUpdateDictationSample() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, body }: { id: string; body: DictationSampleUpdate }) =>
      unwrap(
        await api.PATCH('/api/v1/capture/dictation/samples/{id}', {
          params: { path: { id } },
          body,
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.dictation.samples() }),
  })
}

/** Endgültig löschen: eines, oder mit `null` alle eigenen. */
export function useDeleteDictationSamples() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string | null): Promise<void> => {
      const result =
        id === null
          ? await api.DELETE('/api/v1/capture/dictation/samples')
          : await api.DELETE('/api/v1/capture/dictation/samples/{id}', {
              params: { path: { id } },
            })
      if (!result.response.ok) throw toApiError(result.response.status, result.error)
    },
    onSuccess: (_result, id) => {
      if (id !== null) queryClient.removeQueries({ queryKey: qk.dictation.sample(id) })
      return queryClient.invalidateQueries({ queryKey: qk.dictation.samples(), exact: true })
    },
  })
}

/** Die markierten Diktate im Format der Messreihe (`dataset.local.json`). */
export async function fetchDictationSampleExport(): Promise<DictationSampleExport> {
  return unwrap(await api.GET('/api/v1/capture/dictation/samples/export')) as DictationSampleExport
}

// ── Besorgen ─────────────────────────────────────────────────────────────────

/**
 * Entwertet nach einer Besorgen-Handlung.
 *
 * Immer die ganze Besorgen-Ecke und «Heute» (Ladenkarten, Hinweise). Mit
 * `planning` zusätzlich alles, was Aufgaben und Termine zeigt: eine Sendung
 * hängt an Gängen und Lieferfenstern und erscheint im Kalender.
 */
function invalidateProcurement(
  queryClient: ReturnType<typeof useQueryClient>,
  planning = false,
): void {
  void queryClient.invalidateQueries({ queryKey: qk.procurement.all })
  void queryClient.invalidateQueries({ queryKey: ['today'] })
  // Jedes Löschen füllt den Papierkorb.
  void queryClient.invalidateQueries({ queryKey: qk.trash.all })
  void queryClient.invalidateQueries({ queryKey: qk.completeness.all })
  if (planning) {
    void queryClient.invalidateQueries({ queryKey: qk.tasks.all })
    void queryClient.invalidateQueries({ queryKey: qk.events.all })
    void queryClient.invalidateQueries({ queryKey: qk.calendar.all })
  }
}

// ── Vervollständigen ─────────────────────────────────────────────────────────

/**
 * Die Zahl unvollständiger Einträge (Seitenleiste, «Mehr», Zeile auf
 * «Aktuell»). Neu geladen bei Änderungen (gedrosselt, siehe
 * `useCompletenessRefresh`), beim Zurückkehren ins Fenster und alle 15 Minuten.
 */
export function useCompletenessSummary() {
  return useQuery({
    queryKey: qk.completeness.summary(),
    queryFn: async (): Promise<CompletenessSummaryDto> =>
      unwrap(await api.GET('/api/v1/completeness/summary')),
    refetchInterval: 15 * 60_000,
  })
}

/** Die Warteschlange des Durchgangs (nur solange er offen ist). */
export function useCompletenessQueue(enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: qk.completeness.queue(),
    enabled: computed(() => toValue(enabled)),
    queryFn: async (): Promise<CompletenessQueueDto> =>
      unwrap(await api.GET('/api/v1/completeness/queue', { params: { query: { limit: '500' } } })),
    // Beim Antworten nicht flackern: die alte Liste bleibt, bis die neue da ist.
    placeholderData: keepPreviousData,
  })
}

export function useShops() {
  return useQuery({
    queryKey: qk.procurement.shops(),
    queryFn: async (): Promise<ShopDto[]> => unwrap(await api.GET('/api/v1/procurement/shops')),
  })
}

/**
 * Ortssuche über OpenStreetMap (`docs/spec-ortssuche.md`). `query` ist
 * schon entprellt (`usePlaceSearch`); unter drei Zeichen fragt nichts.
 * Zehn Minuten frisch, wie der Zwischenspeicher des Servers.
 */
export function usePlaceSearchQuery(
  query: MaybeRefOrGetter<string>,
  /** «Genauer suchen» (Nominatim auf dem Server); beim Tippen `false`. */
  explicit: MaybeRefOrGetter<boolean> = false,
) {
  return useQuery({
    queryKey: computed(() => qk.placeSearch(toValue(query), toValue(explicit))),
    queryFn: async ({ signal }): Promise<PlaceSearchResponseDto> =>
      unwrap(
        await api.GET('/api/v1/places/search', {
          params: {
            query: toValue(explicit) ? { q: toValue(query), explicit: '1' } : { q: toValue(query) },
          },
          signal,
        }),
      ),
    enabled: computed(() => placeSearchWanted(toValue(query))),
    staleTime: 10 * 60_000,
    retry: false,
  })
}

export function useCreateShop() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateShopRequest): Promise<ShopDto> =>
      unwrap(await api.POST('/api/v1/procurement/shops', { body })),
    onSuccess: () => invalidateProcurement(queryClient),
  })
}

/** Ein umbenannter Laden heisst auch an seinen Gängen anders — deshalb mit Aufgaben. */
export function useUpdateShop() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; body: UpdateShopRequest }): Promise<ShopDto> =>
      unwrap(
        await api.PATCH('/api/v1/procurement/shops/{id}', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useDeleteShop() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/procurement/shops/{id}', {
        params: { path: { id } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

/** «Ich bin hier»: offene Artikel nach Gangreihenfolge, Pakete am Ort, der Gang. */
export function useShopMode(shopId: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => qk.procurement.shopMode(toValue(shopId) ?? '')),
    enabled: computed(() => Boolean(toValue(shopId))),
    queryFn: async (): Promise<ShopModeDto> =>
      unwrap(
        await api.GET('/api/v1/procurement/shops/{id}/mode', {
          params: { path: { id: toValue(shopId)! } },
        }),
      ),
  })
}

/** Legt einen Einkauf als Aufgabe an — deshalb die volle Entwertung. */
export function usePlanShopTrip() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { shopId: string; body: PlanShopTripRequest }): Promise<TaskDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shops/{id}/plan', {
          params: { path: { id: input.shopId } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

/** Die Einkaufsliste. `enabled` wie bei `useTasks`: die Suche fragt nur bei Bedarf. */
export function useProcurementItems(
  filter: MaybeRefOrGetter<ProcurementItemFilter>,
  enabled: MaybeRefOrGetter<boolean> = true,
) {
  return useQuery({
    queryKey: computed(() => qk.procurement.items(toValue(filter))),
    enabled: computed(() => toValue(enabled)),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ProcurementItemListDto> =>
      unwrap(
        await api.GET('/api/v1/procurement/items', {
          params: { query: { filter: JSON.stringify(toValue(filter)) } },
        }),
      ),
  })
}

export function useProcurementItem(itemId: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => qk.procurement.item(toValue(itemId) ?? '')),
    enabled: computed(() => Boolean(toValue(itemId))),
    queryFn: async (): Promise<ProcurementItemDto> =>
      unwrap(
        await api.GET('/api/v1/procurement/items/{id}', {
          params: { path: { id: toValue(itemId)! } },
        }),
      ),
  })
}

/** Autovervollständigung beim Erfassen — ab dem ersten Zeichen. */
export function useItemSuggestions(q: MaybeRefOrGetter<string>) {
  const query = computed(() => toValue(q).trim().slice(0, 100))
  return useQuery({
    queryKey: computed(() => qk.procurement.suggestions(query.value)),
    enabled: computed(() => query.value.length >= 1),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ItemSuggestionDto[]> =>
      unwrap(
        await api.GET('/api/v1/procurement/items/suggest', {
          params: { query: { q: query.value } },
        }),
      ),
  })
}

/** `relisted` im Ergebnis: ein besorgter Artikel gleichen Namens kam wieder auf die Liste. */
export function useCreateProcurementItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (
      body: CreateProcurementItemRequest,
    ): Promise<ProcurementItemWriteResultDto> =>
      unwrap(await api.POST('/api/v1/procurement/items', { body })),
    onSuccess: () => invalidateProcurement(queryClient),
  })
}

export function useUpdateProcurementItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: UpdateProcurementItemRequest
    }): Promise<ProcurementItemDto> =>
      unwrap(
        await api.PATCH('/api/v1/procurement/items/{id}', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient),
  })
}

export function useDeleteProcurementItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/procurement/items/{id}', {
        params: { path: { id } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateProcurement(queryClient),
  })
}

export function useRelistItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<ProcurementItemDto> =>
      unwrap(await api.POST('/api/v1/procurement/items/{id}/relist', { params: { path: { id } } })),
    onSuccess: () => invalidateProcurement(queryClient),
  })
}

/**
 * Abhaken bzw. zurücknehmen — **kein Hook**.
 *
 * Die Offline-Warteschlange schickt Haken nach, wenn keine Komponente mehr
 * eingehängt ist, und braucht dafür eine schlichte Funktion mit Zeitlimit
 * (`signal`). Wirft `ApiError` mit Status, damit sie zwischen «später
 * nochmal» und «verwerfen» unterscheiden kann; Netzfehler kommen als
 * `TypeError` bzw. `AbortError` durch. Entwertet nichts — das macht der
 * Aufrufer nach dem Nachsenden.
 */
export async function postItemAcquire(
  itemId: string,
  body: AcquireItemRequest,
  signal?: AbortSignal,
): Promise<ProcurementItemDto> {
  return unwrap(
    await api.POST('/api/v1/procurement/items/{id}/acquire', {
      params: { path: { id: itemId } },
      body,
      ...(signal ? { signal } : {}),
    }),
  )
}

/**
 * «Bestellt bei …» ohne Sendung bzw. «Wieder offen» (seit 22.12.2026), für
 * mehrere Artikel in einem Aufruf. Online, ohne Warteschlange. Die Antwort
 * nennt in `changedItemIds`, was sich wirklich geändert hat — darauf zielt
 * das Rückgängig. Entwertet danach in jedem Fall.
 */
export function useOrderItems() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: OrderItemsRequest): Promise<OrderItemsResultDto> =>
      unwrap(await api.POST('/api/v1/procurement/items/order', { body })),
    onSettled: () => invalidateProcurement(queryClient),
  })
}

export function useShipments(
  filter: MaybeRefOrGetter<ShipmentFilter>,
  enabled: MaybeRefOrGetter<boolean> = true,
) {
  return useQuery({
    queryKey: computed(() => qk.procurement.shipments(toValue(filter))),
    enabled: computed(() => toValue(enabled)),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ShipmentPageDto> =>
      unwrap(
        await api.GET('/api/v1/procurement/shipments', {
          params: { query: { filter: JSON.stringify(toValue(filter)) } },
        }),
      ),
  })
}

export function useShipment(shipmentId: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => qk.procurement.shipment(toValue(shipmentId) ?? '')),
    enabled: computed(() => Boolean(toValue(shipmentId))),
    queryFn: async (): Promise<ShipmentDto> =>
      unwrap(
        await api.GET('/api/v1/procurement/shipments/{id}', {
          params: { path: { id: toValue(shipmentId)! } },
        }),
      ),
  })
}

export function useCreateShipment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: CreateShipmentRequest): Promise<ShipmentActionResultDto> =>
      unwrap(await api.POST('/api/v1/procurement/shipments', { body })),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useUpdateShipment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string; body: UpdateShipmentRequest }): Promise<ShipmentDto> =>
      unwrap(
        await api.PATCH('/api/v1/procurement/shipments/{id}', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useDeleteShipment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      const result = await api.DELETE('/api/v1/procurement/shipments/{id}', {
        params: { path: { id } },
      })
      if (result.error) throw toApiError(result.response.status, result.error)
    },
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useSplitShipment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: SplitShipmentRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/split', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

/** Nur für «Rückgängig» des Aufteilens — es gibt keinen Knopf dafür. */
export function useMergeShipment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: MergeShipmentRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/merge', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useMarkShipmentReady() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: MarkShipmentReadyRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/ready', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useUnreadyShipment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/unready', {
          params: { path: { id: input.id } },
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useSetShipmentDone() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: SetShipmentDoneRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/done', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useCreateReturn() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: CreateReturnRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/return', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useSetDeliveryWindow() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: DeliveryWindowRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/delivery-window', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useRemoveDeliveryWindow() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.DELETE('/api/v1/procurement/shipments/{id}/delivery-window', {
          params: { path: { id: input.id } },
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function usePlanErrand() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      id: string
      body: PlanErrandRequest
    }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.POST('/api/v1/procurement/shipments/{id}/plan-errand', {
          params: { path: { id: input.id } },
          body: input.body,
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}

export function useUnplanErrand() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { id: string }): Promise<ShipmentActionResultDto> =>
      unwrap(
        await api.DELETE('/api/v1/procurement/shipments/{id}/errand', {
          params: { path: { id: input.id } },
        }),
      ),
    onSuccess: () => invalidateProcurement(queryClient, true),
  })
}
