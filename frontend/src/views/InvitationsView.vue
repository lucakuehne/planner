<script setup lang="ts">
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { InvitationDto } from '@planner/shared'
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api, toApiError } from '@/api/client'
import { qk } from '@/api/queryKeys'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import Input from '@/components/ui/Input.vue'

/**
 * Einladungen verwalten.
 *
 * Es steht kein SMTP-Zugang zur Verfügung: der erzeugte Link wird angezeigt
 * und muss selbst weitergegeben werden. Er ist genau einmal sichtbar — danach
 * liegt in der Datenbank nur noch sein Hash.
 */
const queryClient = useQueryClient()

const email = ref('')
const formError = ref('')
const freshLink = ref<string | null>(null)
const copied = ref(false)

const invitations = useQuery({
  queryKey: qk.auth.invitations(),
  queryFn: async (): Promise<InvitationDto[]> => {
    const { data, error, response } = await api.GET('/api/v1/auth/invitations')
    if (error || !data) throw toApiError(response.status, error)
    return data
  },
})

const create = useMutation({
  mutationFn: async (): Promise<{ inviteUrl: string }> => {
    const trimmed = email.value.trim()
    const { data, error, response } = await api.POST('/api/v1/auth/invitations', {
      body: trimmed ? { email: trimmed } : {},
    })
    if (error || !data) throw toApiError(response.status, error)
    return data
  },
  onSuccess: async (data) => {
    freshLink.value = data.inviteUrl
    copied.value = false
    email.value = ''
    formError.value = ''
    await queryClient.invalidateQueries({ queryKey: qk.auth.invitations() })
  },
  onError: (error: Error) => {
    formError.value = error.message
    freshLink.value = null
  },
})

const revoke = useMutation({
  mutationFn: async (id: string): Promise<void> => {
    const { error, response } = await api.DELETE('/api/v1/auth/invitations/{id}', {
      params: { path: { id } },
    })
    if (error) throw toApiError(response.status, error)
  },
  onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.auth.invitations() }),
})

async function copyLink(): Promise<void> {
  if (!freshLink.value) return
  try {
    await navigator.clipboard.writeText(freshLink.value)
    copied.value = true
  } catch {
    // Zwischenablage kann verweigert werden (fehlende Berechtigung, kein
    // sicherer Kontext). Der Link steht ohnehin sichtbar da.
    copied.value = false
  }
}

const dateFormat = new Intl.DateTimeFormat('de-CH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Zurich',
})

function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso))
}

function status(invitation: InvitationDto): { label: string; tone: string } {
  if (invitation.redeemedAt) {
    return { label: `Eingelöst am ${formatDate(invitation.redeemedAt)}`, tone: 'text-success' }
  }
  if (new Date(invitation.expiresAt).getTime() <= Date.now()) {
    return { label: 'Abgelaufen', tone: 'text-muted-foreground' }
  }
  return { label: `Gültig bis ${formatDate(invitation.expiresAt)}`, tone: 'text-muted-foreground' }
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-4 py-8 sm:py-12">
    <header class="mb-8 flex items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Einladungen</h1>
        <p class="text-sm text-muted-foreground">
          Neue Konten entstehen ausschliesslich über einen Einladungslink.
        </p>
      </div>
      <RouterLink to="/"><Button variant="ghost" size="sm">Zurück</Button></RouterLink>
    </header>

    <Card class="mb-6 p-6">
      <form class="flex flex-col gap-3 sm:flex-row sm:items-end" @submit.prevent="create.mutate()">
        <div class="flex-1 space-y-2">
          <label for="invite-email" class="text-sm font-medium">
            E-Mail-Adresse <span class="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Input
            id="invite-email"
            v-model="email"
            type="email"
            placeholder="partner@example.com"
            autocomplete="off"
          />
        </div>
        <Button type="submit" :loading="create.isPending.value">Link erzeugen</Button>
      </form>
      <p class="mt-2 text-xs text-muted-foreground">
        Die Adresse dient nur der Übersicht — es wird keine E-Mail versendet.
      </p>

      <Alert v-if="formError" variant="destructive" class="mt-4">{{ formError }}</Alert>

      <Alert v-if="freshLink" variant="warning" class="mt-4">
        <p class="font-medium">Dieser Link ist nur jetzt sichtbar.</p>
        <p class="mt-1">
          Er wird nicht gespeichert und lässt sich später nicht erneut anzeigen. Bitte gleich
          weitergeben.
        </p>
        <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <code class="flex-1 break-all rounded bg-background/60 px-2 py-1.5 text-xs">
            {{ freshLink }}
          </code>
          <Button variant="outline" size="sm" @click="copyLink">
            {{ copied ? 'Kopiert' : 'Kopieren' }}
          </Button>
        </div>
      </Alert>
    </Card>

    <Card class="divide-y">
      <p v-if="invitations.isPending.value" class="p-6 text-sm text-muted-foreground">
        Wird geladen …
      </p>
      <p v-else-if="!invitations.data.value?.length" class="p-6 text-sm text-muted-foreground">
        Noch keine Einladungen erstellt.
      </p>
      <div
        v-for="invitation in invitations.data.value ?? []"
        v-else
        :key="invitation.id"
        class="flex items-center justify-between gap-4 p-4"
      >
        <div class="min-w-0">
          <p class="truncate text-sm font-medium">
            {{ invitation.email ?? 'Ohne Adresse' }}
          </p>
          <p class="text-xs" :class="status(invitation).tone">
            {{ status(invitation).label }}
          </p>
        </div>
        <Button
          v-if="!invitation.redeemedAt"
          variant="ghost"
          size="sm"
          :loading="revoke.isPending.value && revoke.variables.value === invitation.id"
          @click="revoke.mutate(invitation.id)"
        >
          Zurückziehen
        </Button>
      </div>
    </Card>
  </div>
</template>
