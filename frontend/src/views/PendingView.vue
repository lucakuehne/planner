<script setup lang="ts">
import type { EventPrefill, PendingConfirmationDto } from '@planner/shared'
import { CalendarPlus, Inbox } from 'lucide-vue-next'
import { ref } from 'vue'
import { ApiError } from '@/api/client'
import { useDismissPending, usePendingList } from '@/api/queries'
import EventDialog from '@/components/event/EventDialog.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { formatDuration, formatRelative } from '@/composables/useFormat'

/**
 * „Zu bestätigen": Termin-Vorschläge, die auf einen Menschen warten.
 *
 * Der Normalfall, nicht die Ausnahme: wer abhakt, während kein Tab offen ist,
 * findet den Vorschlag hier. Ein Klick öffnet denselben Dialog mit denselben
 * Werten, wie er sonst von selbst aufgegangen wäre.
 */
const list = usePendingList()
const dismiss = useDismissPending()

const current = ref<PendingConfirmationDto | null>(null)
// Einmal beim Öffnen gesetzt: frischt der Live-Strom die Liste auf, darf das
// den offenen Dialog nicht zurücksetzen.
const prefill = ref<EventPrefill | null>(null)
const dialogOpen = ref(false)
const error = ref('')
const confirmDismissId = ref<string | null>(null)

function openDialog(pending: PendingConfirmationDto): void {
  error.value = ''
  current.value = pending
  prefill.value = { ...pending.prefill }
  dialogOpen.value = true
}

async function remove(id: string): Promise<void> {
  error.value = ''
  try {
    await dismiss.mutateAsync(id)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  } finally {
    confirmDismissId.value = null
  }
}

function summary(pending: PendingConfirmationDto): string {
  const parts: string[] = []
  if (pending.prefill.location) parts.push(pending.prefill.location)
  if (pending.prefill.durationMinutes) parts.push(formatDuration(pending.prefill.durationMinutes))
  return parts.join(' · ')
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:py-10">
    <div>
      <h1 class="text-2xl font-semibold tracking-tight">Zu bestätigen</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        Termine, die eine Regel vorschlägt. Wann genau, entscheidest du — der Vorschlag bringt die
        übrigen Werte mit.
      </p>
    </div>

    <Alert v-if="error" variant="destructive">{{ error }}</Alert>

    <div
      v-if="list.isSuccess.value && (list.data.value ?? []).length === 0"
      class="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground"
    >
      <Inbox class="size-8" aria-hidden="true" />
      <p class="text-sm">Nichts zu bestätigen.</p>
    </div>

    <Card v-else-if="(list.data.value ?? []).length">
      <div
        v-for="pending in list.data.value ?? []"
        :key="pending.id"
        class="flex flex-wrap items-center gap-3 border-b px-4 py-3 last:border-b-0"
        data-testid="pending-row"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium">{{ pending.prefill.title || 'Termin' }}</p>
          <p v-if="summary(pending)" class="text-sm text-muted-foreground">
            {{ summary(pending) }}
          </p>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Aus der Regel »{{ pending.ruleName }}«
            <template v-if="pending.sourceEntityTitle">
              nach „{{ pending.sourceEntityTitle }}"</template
            >
            · {{ formatRelative(pending.createdAt) }}
          </p>
        </div>
        <Button size="sm" @click="openDialog(pending)">
          <CalendarPlus class="size-4" aria-hidden="true" />
          Termin anlegen
        </Button>
        <Button
          v-if="confirmDismissId !== pending.id"
          size="sm"
          variant="ghost"
          class="text-muted-foreground"
          @click="confirmDismissId = pending.id"
        >
          Verwerfen
        </Button>
        <template v-else>
          <span class="text-sm text-muted-foreground">Wirklich verwerfen?</span>
          <Button
            size="sm"
            variant="destructive"
            :loading="dismiss.isPending.value"
            @click="remove(pending.id)"
          >
            Ja
          </Button>
          <Button size="sm" variant="ghost" @click="confirmDismissId = null">Nein</Button>
        </template>
      </div>
    </Card>

    <EventDialog
      v-if="current"
      :open="dialogOpen"
      :prefill="prefill"
      :pending-confirmation-id="current.id"
      :suggested-by="current.ruleName"
      @close="((dialogOpen = false), (current = null))"
    />
  </div>
</template>
