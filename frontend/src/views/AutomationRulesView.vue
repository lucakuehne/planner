<script setup lang="ts">
import type { AutomationRuleDto } from '@planner/shared'
import { Plus, Workflow } from 'lucide-vue-next'
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ApiError } from '@/api/client'
import { useDeleteRule, useRules, useSaveRule } from '@/api/queries'
import AutomationTabs from '@/components/automation/AutomationTabs.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { formatRelative } from '@/composables/useFormat'

/**
 * Die Regeln: was automatisch geschieht, in einem Satz je Regel.
 *
 * Eine Regel, die sich nach fünf Fehlschlägen abgeschaltet hat, sagt es hier
 * sichtbar — mit dem letzten Fehler und einem Knopf zum Wiedereinschalten,
 * der die Zählung neu beginnt.
 */
const rules = useRules()
const save = useSaveRule()
const remove = useDeleteRule()
const error = ref('')
const confirmDeleteId = ref<string | null>(null)

function scopeLabel(rule: AutomationRuleDto): string {
  if (rule.scope === 'GLOBAL') return 'überall'
  return `an „${rule.targetEntityTitle ?? 'gelöschtem Objekt'}"`
}

async function setEnabled(rule: AutomationRuleDto, enabled: boolean): Promise<void> {
  error.value = ''
  try {
    await save.mutateAsync({ id: rule.id, body: { enabled } })
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  }
}

async function deleteRule(id: string): Promise<void> {
  error.value = ''
  try {
    await remove.mutateAsync(id)
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : 'Das hat nicht geklappt.'
  } finally {
    confirmDeleteId.value = null
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:py-10">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight">Automatisierung</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          Wenn etwas passiert und eine Bedingung zutrifft, tut eine Regel etwas — bis zu drei Regeln
          hintereinander, jede Änderung im Protokoll und zurücknehmbar.
        </p>
      </div>
      <RouterLink :to="{ name: 'automatisierung-regel-neu' }">
        <Button size="sm">
          <Plus class="size-4" aria-hidden="true" />
          Neue Regel
        </Button>
      </RouterLink>
    </div>

    <AutomationTabs />

    <Alert v-if="error" variant="destructive">{{ error }}</Alert>

    <div
      v-if="rules.isSuccess.value && (rules.data.value ?? []).length === 0"
      class="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground"
    >
      <Workflow class="size-8" aria-hidden="true" />
      <p class="text-sm">Noch keine Regeln.</p>
    </div>

    <Card v-else-if="(rules.data.value ?? []).length">
      <div
        v-for="rule in rules.data.value ?? []"
        :key="rule.id"
        class="flex flex-wrap items-start gap-3 border-b px-4 py-3 last:border-b-0"
        data-testid="rule-row"
      >
        <label
          class="mt-0.5 flex items-center"
          :title="rule.enabled ? 'Ausschalten' : 'Einschalten'"
        >
          <input
            type="checkbox"
            class="size-4"
            :checked="rule.enabled"
            :aria-label="`${rule.name} ${rule.enabled ? 'ausschalten' : 'einschalten'}`"
            @change="setEnabled(rule, ($event.target as HTMLInputElement).checked)"
          />
        </label>
        <div class="min-w-0 flex-1">
          <p class="font-medium" :class="rule.enabled ? '' : 'text-muted-foreground'">
            {{ rule.name }}
            <span class="text-xs font-normal text-muted-foreground">· {{ scopeLabel(rule) }}</span>
          </p>
          <p class="text-sm text-muted-foreground">{{ rule.summary }}</p>
          <p class="mt-0.5 text-xs text-muted-foreground">
            <template v-if="rule.lastRunAt">zuletzt {{ formatRelative(rule.lastRunAt) }}</template>
            <template v-else>noch nie ausgelöst</template>
            <template v-if="rule.runCount24h"> · {{ rule.runCount24h }}× in 24 Stunden</template>
          </p>
          <div
            v-if="!rule.enabled && rule.consecutiveFailures >= 5"
            class="mt-2 space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm"
          >
            <p>Nach {{ rule.consecutiveFailures }} Fehlschlägen in Folge abgeschaltet.</p>
            <p v-if="rule.lastError" class="text-xs text-muted-foreground">{{ rule.lastError }}</p>
            <Button size="sm" variant="outline" @click="setEnabled(rule, true)">
              Wieder einschalten
            </Button>
          </div>
          <p
            v-else-if="rule.lastError && rule.consecutiveFailures > 0"
            class="mt-1 text-xs text-destructive"
          >
            Zuletzt fehlgeschlagen: {{ rule.lastError }}
          </p>
        </div>
        <div class="flex items-center gap-1">
          <RouterLink :to="{ name: 'automatisierung-regel', params: { id: rule.id } }">
            <Button size="sm" variant="ghost">Bearbeiten</Button>
          </RouterLink>
          <Button
            v-if="confirmDeleteId !== rule.id"
            size="sm"
            variant="ghost"
            class="text-destructive"
            @click="confirmDeleteId = rule.id"
          >
            Löschen
          </Button>
          <template v-else>
            <Button
              size="sm"
              variant="destructive"
              :loading="remove.isPending.value"
              @click="deleteRule(rule.id)"
            >
              Ja, löschen
            </Button>
            <Button size="sm" variant="ghost" @click="confirmDeleteId = null">Nein</Button>
          </template>
        </div>
      </div>
    </Card>
  </div>
</template>
