<script setup lang="ts">
import { describeProcurementBriefing, type NotificationDto } from '@planner/shared'
import { Bell, CheckCheck, ChevronDown, Sun, Workflow } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  useEvent,
  useMarkAllRead,
  useMarkRead,
  useNotifications,
  useTask,
  useUnreadCount,
} from '@/api/queries'
import EventDialog from '@/components/event/EventDialog.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { formatDate, formatRelative, formatTime } from '@/composables/useFormat'
import { openShipment } from '@/composables/useProcurementDialogs'
import { titleWithParent } from '@/lib/steps'

/**
 * Das Benachrichtigungszentrum: Erinnerungen, Morgen-Briefing, Hinweise aus
 * Regeln — nur in der Anwendung, nichts wird versendet.
 *
 * Ein Klick markiert als gelesen und öffnet, worum es geht: den Termin oder
 * die Aufgabe im gewohnten Dialog, das Briefing aufgeklappt an Ort und Stelle.
 * Gelöscht wird nichts — eine Benachrichtigung bleibt nachlesbar, bis sie nach
 * 90 Tagen von selbst verschwindet.
 */
const onlyUnread = ref(false)
const notifications = useNotifications(onlyUnread)
const unread = useUnreadCount()
const markRead = useMarkRead()
const markAllRead = useMarkAllRead()

const items = computed(() => notifications.data.value?.pages.flatMap((page) => page.items) ?? [])
const expandedBriefing = ref<string | null>(null)

const openTaskId = ref<string | null>(null)
const openEventId = ref<string | null>(null)
const task = useTask(openTaskId)
const event = useEvent(openEventId)

const ICONS = { REMINDER: Bell, BRIEFING: Sun, RULE_NOTICE: Workflow } as const

function open(notification: NotificationDto): void {
  if (!notification.readAt) markRead.mutate(notification.id)
  if (notification.kind === 'BRIEFING') {
    expandedBriefing.value = expandedBriefing.value === notification.id ? null : notification.id
    return
  }
  if (notification.link?.entityType === 'TASK') openTaskId.value = notification.link.entityId
  else if (notification.link?.entityType === 'EVENT') openEventId.value = notification.link.entityId
  // «Sendung überfällig»: öffnet die Sendung im gemeinsamen Dialog der AppShell.
  else if (notification.link?.entityType === 'SHIPMENT') openShipment(notification.link.entityId)
}

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`
}
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Benachrichtigungen</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          Erinnerungen, dein Morgen-Briefing und Hinweise aus Regeln.
        </p>
      </div>
      <Button
        v-if="(unread.data.value?.unread ?? 0) > 0"
        size="sm"
        variant="outline"
        :loading="markAllRead.isPending.value"
        @click="markAllRead.mutate()"
      >
        <CheckCheck class="size-4" aria-hidden="true" />
        Alle als gelesen
      </Button>
    </div>

    <div class="flex gap-1" role="group" aria-label="Filter">
      <button
        v-for="choice in [false, true]"
        :key="String(choice)"
        type="button"
        class="rounded-full border px-3 py-1.5 text-sm"
        :class="
          onlyUnread === choice
            ? 'border-foreground bg-foreground text-background'
            : 'text-muted-foreground hover:bg-accent'
        "
        :aria-pressed="onlyUnread === choice"
        @click="onlyUnread = choice"
      >
        {{ choice ? 'Ungelesen' : 'Alle' }}
      </button>
    </div>

    <div
      v-if="notifications.isSuccess.value && items.length === 0"
      class="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground"
    >
      <Bell class="size-8" aria-hidden="true" />
      <p class="text-sm">{{ onlyUnread ? 'Alles gelesen.' : 'Noch keine Benachrichtigungen.' }}</p>
    </div>

    <Card v-else-if="items.length">
      <div
        v-for="notification in items"
        :key="notification.id"
        class="border-b last:border-b-0"
        data-testid="notification"
      >
        <button
          type="button"
          class="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-accent/50"
          @click="open(notification)"
        >
          <component
            :is="ICONS[notification.kind]"
            class="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <p class="text-sm" :class="notification.readAt ? '' : 'font-medium'">
              {{ notification.title }}
            </p>
            <p v-if="notification.body" class="text-sm text-muted-foreground">
              {{ notification.body }}
            </p>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {{ formatRelative(notification.createdAt) }}
            </p>
          </div>
          <ChevronDown
            v-if="notification.kind === 'BRIEFING'"
            class="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform"
            :class="expandedBriefing === notification.id ? 'rotate-180' : ''"
            aria-hidden="true"
          />
          <span
            v-if="!notification.readAt"
            class="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
            aria-label="ungelesen"
          />
        </button>

        <!-- Das Briefing aufgeklappt: die Lage beim Erstellen, nicht live. -->
        <div
          v-if="notification.briefing && expandedBriefing === notification.id"
          class="space-y-3 px-4 pb-4 pl-11 text-sm"
          data-testid="briefing"
        >
          <section v-if="notification.briefing.events.length">
            <h3 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Termine
            </h3>
            <ul class="mt-1 space-y-0.5">
              <li v-for="item in notification.briefing.events" :key="item.id">
                <span class="tabular-nums text-muted-foreground">
                  {{ item.isAllDay ? 'ganztägig' : formatTime(item.startsAt) }}
                </span>
                {{ item.title }}
              </li>
            </ul>
            <p
              v-if="notification.briefing.eventCount > notification.briefing.events.length"
              class="text-xs text-muted-foreground"
            >
              und {{ notification.briefing.eventCount - notification.briefing.events.length }}
              weitere
            </p>
          </section>
          <section v-if="notification.briefing.dueTasks.length">
            <h3 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Heute fällig
            </h3>
            <ul class="mt-1 space-y-0.5">
              <li v-for="item in notification.briefing.dueTasks" :key="item.id">
                {{ titleWithParent(item.title, item.parentTitle) }}
              </li>
            </ul>
          </section>
          <section v-if="notification.briefing.readyTasks?.length">
            <h3 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Bereit
            </h3>
            <ul class="mt-1 space-y-0.5">
              <li v-for="item in notification.briefing.readyTasks" :key="item.id">
                {{ titleWithParent(item.title, item.parentTitle) }}
              </li>
            </ul>
          </section>
          <section v-if="notification.briefing.overdueTasks.length">
            <h3 class="text-xs font-medium uppercase tracking-wide text-destructive">Überfällig</h3>
            <ul class="mt-1 space-y-0.5">
              <li v-for="item in notification.briefing.overdueTasks" :key="item.id">
                {{ titleWithParent(item.title, item.parentTitle) }}
                <span class="text-xs text-muted-foreground">seit {{ formatDate(item.date) }}</span>
              </li>
            </ul>
          </section>
          <!-- Ältere Briefings kennen Besorgen noch nicht (`procurement` fehlt). -->
          <p
            v-if="
              notification.briefing.procurement &&
              describeProcurementBriefing(notification.briefing.procurement)
            "
          >
            {{ describeProcurementBriefing(notification.briefing.procurement) }}
          </p>
          <p class="text-muted-foreground">
            <template v-if="notification.briefing.capacityMinutes">
              {{ hours(notification.briefing.occupiedMinutes) }} von
              {{ hours(notification.briefing.capacityMinutes) }} verplant{{
                notification.briefing.isOverloaded ? ' — überlastet' : ''
              }}.
            </template>
            <RouterLink :to="{ name: 'aktuell' }" class="underline-offset-2 hover:underline">
              Zu «Aktuell»
            </RouterLink>
          </p>
        </div>
      </div>
    </Card>

    <div v-if="notifications.hasNextPage.value" class="flex justify-center">
      <Button
        variant="outline"
        size="sm"
        :loading="notifications.isFetchingNextPage.value"
        @click="notifications.fetchNextPage()"
      >
        Ältere laden
      </Button>
    </div>

    <TaskDialog
      :open="Boolean(openTaskId && task.data.value)"
      :task="task.data.value ?? null"
      @close="openTaskId = null"
    />
    <EventDialog
      :open="Boolean(openEventId && event.data.value)"
      :event="event.data.value ?? null"
      @close="openEventId = null"
    />
  </div>
</template>
