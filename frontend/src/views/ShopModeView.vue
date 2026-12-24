<script setup lang="ts">
import type { ProcurementItemDto, ShipmentDto, TaskDto } from '@planner/shared'
import { useOnline } from '@vueuse/core'
import { ArrowLeft, CloudOff, MapPin, PackageCheck, ShoppingBasket } from 'lucide-vue-next'
import { computed, nextTick, onMounted, reactive, ref, useId, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useCompleteTask, useReopenTask, useSetShipmentDone, useShopMode } from '@/api/queries'
import ItemRow from '@/components/procurement/ItemRow.vue'
import TaskDialog from '@/components/task/TaskDialog.vue'
import TaskRow from '@/components/task/TaskRow.vue'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { overlayPendingTicks, useItemTicks } from '@/composables/useItemTicks'
import { useModalFocus } from '@/composables/useModalFocus'
import { showNotice } from '@/composables/useNotices'
import { useTimedQuestion } from '@/composables/useTimedQuestion'
import { basketOf, dropBasket, hasBasket } from '@/composables/shopBaskets'
import { openShipment } from '@/composables/useProcurementDialogs'
import { formatPlainDateRelative } from '@/components/procurement/procurementFormat'
import { overrideQuestion, type OverrideQuestion } from '@/lib/steps'

/**
 * Der Ladenmodus: «Ich bin hier».
 *
 * Zuoberst «Aufgaben hier»: was sich an diesem Ort erledigen lässt («Auto
 * waschen» an der Waschstrasse; `docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 7.6), mit Haken wie in der Liste. Darunter die Pakete, die hier abzuholen
 * oder abzugeben sind, dann die
 * Artikel in der gelernten Gangreihenfolge. Grosse Zeilen (mindestens
 * 56 px), weil man mit einer Hand tippt. Artikel-Haken funktionieren auch
 * ohne Empfang — sie warten und werden später nachgesendet; Pakete und
 * «Einkauf abschliessen» brauchen Empfang (sie lösen Folgen an Aufgaben aus,
 * die man nicht blind auf später verschieben will).
 */
const props = defineProps<{ shopId: string }>()
const router = useRouter()
const online = useOnline()

const mode = useShopMode(() => props.shopId)
const { tick, pending, startTrip } = useItemTicks(() => props.shopId)
const setDone = useSetShipmentDone()
const completeTask = useCompleteTask()
const reopenTask = useReopenTask()

// Der Korb («Im Korb») lebt in `shopBaskets` — modulweit und für die Sitzung.
const basket = computed(() => basketOf(props.shopId))

/*
 * Jeder Einkauf zählt seine Haken-Positionen ab 0 — aber nur ein **neuer**
 * Einkauf. Liegt schon etwas im Korb, kommt man von einem kurzen Abstecher
 * zurück; finge die Zählung dann wieder bei 0 an, zögen die Artikel hinten
 * im Laden die gelernte Reihenfolge Richtung Eingang.
 */
function startTripIfNew(): void {
  if (!hasBasket(props.shopId)) startTrip()
}
onMounted(startTripIfNew)
watch(() => props.shopId, startTripIfNew)

/**
 * Zurückgenommene Haken, bis der Server den Artikel wieder als offen
 * liefert — sonst verschwände er zwischen Korb und Liste für einen Moment.
 */
const restored = reactive(new Map<string, ProcurementItemDto>())

const serverItems = computed(() => overlayPendingTicks(mode.data.value?.items ?? [], pending.value))
watch(serverItems, (items) => {
  for (const item of items) if (item.acquiredAt === null) restored.delete(item.id)
})

const openItems = computed(() => {
  const inBasket = basket.value.items
  const fromServer = serverItems.value.filter(
    (item) => item.acquiredAt === null && !inBasket.has(item.id),
  )
  const seen = new Set(fromServer.map((item) => item.id))
  return [...fromServer, ...[...restored.values()].filter((item) => !seen.has(item.id))]
})

/** Im Korb: was hier abgehakt wurde — und wartende Haken nach einem Neuladen. */
const basketItems = computed(() => {
  const local = [...basket.value.items.values()]
  const ids = new Set(local.map((item) => item.id))
  const waiting = serverItems.value.filter((item) => item.acquiredAt !== null && !ids.has(item.id))
  return [...local, ...waiting]
})
const waitingIds = computed(() => new Set(pending.value.map((t) => t.itemId)))
// Alle wartenden Haken des Mandanten, nicht nur die dieses Ladens: sie
// warten alle auf dasselbe Netz.
const waitingCount = computed(() => pending.value.length)

function tickItem(item: ProcurementItemDto): void {
  const acquired = { ...item, acquiredAt: new Date().toISOString(), state: 'ACQUIRED' as const }
  basket.value.items.set(item.id, acquired)
  restored.delete(item.id)
  void tick(item, true).then((outcome) => {
    // Gescheitert (gelöscht, keine Rechte): wieder auf die Liste.
    if (outcome === 'failed') basket.value.items.delete(item.id)
  })
}

function untickItem(item: ProcurementItemDto): void {
  basket.value.items.delete(item.id)
  const open = { ...item, acquiredAt: null, state: 'OPEN' as const }
  restored.set(item.id, open)
  void tick(item, false)
}

// ── Aufgaben hier ────────────────────────────────────────────────────────────

const placeTasks = computed(() => mode.data.value?.tasks ?? [])
const editing = ref<TaskDto | null>(null)

// ── Pakete ───────────────────────────────────────────────────────────────────

const packages = computed(() => {
  const data = mode.data.value
  const server = [...(data?.pickups ?? []), ...(data?.dropoffs ?? [])]
  const ids = new Set(server.map((s) => s.id))
  const done = [...basket.value.packages.values()].filter((s) => !ids.has(s.id))
  return [...server, ...done]
})
const pickups = computed(() => packages.value.filter((s) => s.direction === 'IN'))
const dropoffs = computed(() => packages.value.filter((s) => s.direction === 'OUT'))
const busyPackage = ref<string | null>(null)

function packageDone(shipment: ShipmentDto): boolean {
  return basket.value.packages.has(shipment.id)
}

async function togglePackage(shipment: ShipmentDto): Promise<void> {
  if (!online.value || busyPackage.value) return
  const done = !packageDone(shipment)
  busyPackage.value = shipment.id
  try {
    await setDone.mutateAsync({ id: shipment.id, body: { done } })
    if (done) basket.value.packages.set(shipment.id, shipment)
    else basket.value.packages.delete(shipment.id)
  } catch (cause) {
    showNotice('Besorgen', cause instanceof Error ? cause.message : 'Das hat nicht geklappt.')
  } finally {
    busyPackage.value = null
  }
}

function packageLine(shipment: ShipmentDto): string {
  const parts: string[] = []
  if (shipment.direction === 'IN' && shipment.pickupUntil) {
    parts.push(`bis ${formatPlainDateRelative(shipment.pickupUntil)}`)
  }
  if (shipment.direction === 'OUT' && shipment.sendBy) {
    parts.push(`bis ${formatPlainDateRelative(shipment.sendBy)}`)
  }
  if (shipment.tracking && !/^https?:/i.test(shipment.tracking)) parts.push(shipment.tracking)
  return parts.join(' · ')
}

// ── Einkauf abschliessen ─────────────────────────────────────────────────────

const asking = ref(false)
/** Dieselbe Rückfrage wie in der Liste: Der Gang wartet noch, auf Offenes oder auf die Zeit. */
const blocked = useTimedQuestion<OverrideQuestion & { taskId: string }>()
// Ein anderer Ort: Die Frage galt dem Gang des vorigen.
watch(
  () => props.shopId,
  () => {
    asking.value = false
    blocked.value = null
  },
)
const finishing = ref(false)

/*
 * Die Rückfrage ersetzt den Knopf «Einkauf abschliessen»; ohne Hilfe fiele
 * der Fokus dabei auf `body`. Sie ist nicht modal (kein `aria-modal`, Tab
 * bleibt frei, die Liste scrollt weiter, keine Scroll-Sperre): beim
 * Erscheinen auf «Nein», danach zurück auf den Knopf.
 */
const question = ref<HTMLElement | null>(null)
const questionTextId = useId()
useModalFocus(question, {
  initialFocus: (root) => root.querySelector<HTMLElement>('button'),
  returnFallback: () => document.querySelector<HTMLElement>('[data-testid="finish-trip"]'),
  lockScroll: false,
})
/*
 * Nur Pakete, die am Gang dieses Einkaufs hängen: nur die erledigt das
 * Abschliessen mit (Folge 5). Ein Paket ohne Gang oder an einem anderen Gang
 * bliebe offen — danach zu fragen, versprach etwas Falsches.
 */
const uncheckedTripPackages = computed(() => {
  const taskId = mode.data.value?.task?.id
  if (!taskId) return []
  return packages.value.filter((s) => !packageDone(s) && s.task?.id === taskId)
})
const uncheckedPackages = computed(() => uncheckedTripPackages.value.length)
const uncheckedVerb = computed(() => {
  const list = uncheckedTripPackages.value
  const hasIn = list.some((s) => s.direction === 'IN')
  const hasOut = list.some((s) => s.direction === 'OUT')
  if (hasIn && hasOut) return 'abgeholt bzw. abgegeben'
  return hasIn ? 'abgeholt' : 'abgegeben'
})

function finish(): void {
  const task = mode.data.value?.task
  if (!task) {
    void router.push({ name: 'besorgen' })
    return
  }
  // Der Gang erledigt alle Pakete an ihm mit — einmal nachfragen, wenn
  // welche nicht abgehakt sind.
  if (uncheckedPackages.value > 0 && !asking.value) {
    asking.value = true
    return
  }
  void complete(task.id)
}

async function complete(taskId: string, override = false): Promise<void> {
  asking.value = false
  blocked.value = null
  finishing.value = true
  const remaining = openItems.value.length
  try {
    await completeTask.mutateAsync({
      id: taskId,
      ...(override ? { overrideDependencyLock: true } : {}),
    })
    dropBasket(props.shopId)
    showNotice(
      'Besorgen',
      remaining > 0 ? `Einkauf abgeschlossen · ${remaining} noch offen` : 'Einkauf abgeschlossen',
      {
        label: 'Rückgängig',
        run: async () => {
          await reopenTask.mutateAsync(taskId)
        },
      },
    )
    void router.push({ name: 'besorgen' })
  } catch (cause) {
    const question = overrideQuestion(cause, new Date(), 'Trotzdem abschliessen')
    if (question) {
      blocked.value = { taskId, ...question }
      return
    }
    showNotice('Besorgen', cause instanceof Error ? cause.message : 'Das hat nicht geklappt.')
    // Nach «Ja» war der Knopf während des Ladens deaktiviert und der Fokus
    // fiel auf `body`: zurück auf «Einkauf abschliessen».
    finishing.value = false
    await nextTick()
    const active = document.activeElement
    if (!active || active === document.body) {
      document.querySelector<HTMLElement>('[data-testid="finish-trip"]')?.focus()
    }
  } finally {
    finishing.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 pt-4 sm:pt-8" data-testid="shop-mode">
    <div class="flex items-center gap-2">
      <RouterLink
        :to="{ name: 'besorgen' }"
        class="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
        aria-label="Zurück zur Liste"
      >
        <ArrowLeft class="size-5" aria-hidden="true" />
      </RouterLink>
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-2xl font-semibold tracking-tight">
          {{ mode.data.value?.shop.name ?? 'Ort' }}
        </h1>
        <p
          v-if="!online || waitingCount > 0"
          class="flex items-center gap-1.5 text-sm text-muted-foreground"
          data-testid="shop-mode-offline"
        >
          <CloudOff class="size-4" aria-hidden="true" />
          <template v-if="waitingCount > 0">
            {{ waitingCount === 1 ? '1 Haken wartet' : `${waitingCount} Haken warten` }} auf Empfang
          </template>
          <template v-else>Kein Empfang — Haken werden nachgesendet</template>
        </p>
      </div>
    </div>

    <p v-if="mode.isError.value" class="text-sm text-destructive">
      Diesen Ort gibt es nicht (mehr).
      <RouterLink :to="{ name: 'besorgen' }" class="underline">Zur Liste</RouterLink>
    </p>
    <p v-else-if="!mode.data.value" class="text-sm text-muted-foreground">Lädt …</p>

    <template v-else>
      <!-- Ohne Empfang gesperrt wie die Pakete: Abhaken hat Folgen (Serien,
           Sendungen), die man nicht blind auf später verschiebt. -->
      <section v-if="placeTasks.length > 0" class="space-y-1.5" data-testid="shop-mode-tasks">
        <h2 class="text-sm font-semibold">
          Aufgaben hier
          <span class="font-normal text-muted-foreground">· {{ placeTasks.length }}</span>
        </h2>
        <Card class="overflow-hidden" :class="online ? '' : 'opacity-60'" :inert="!online">
          <TaskRow
            v-for="task in placeTasks"
            :key="task.id"
            :task="task"
            :current-place-id="shopId"
            @edit="editing = $event"
          />
        </Card>
        <p v-if="!online" class="text-xs text-muted-foreground">
          Aufgaben abhaken braucht Empfang.
        </p>
      </section>

      <section v-if="pickups.length > 0 || dropoffs.length > 0" class="space-y-3">
        <div
          v-for="group in [
            { key: 'pickups', title: 'Abholen hier', list: pickups },
            { key: 'dropoffs', title: 'Abgeben hier', list: dropoffs },
          ]"
          :key="group.key"
        >
          <template v-if="group.list.length > 0">
            <h2 class="mb-1.5 text-sm font-semibold">{{ group.title }}</h2>
            <Card class="overflow-hidden">
              <div
                v-for="shipment in group.list"
                :key="shipment.id"
                class="flex min-h-14 items-center gap-3 border-b px-3 py-2 last:border-b-0"
                data-testid="shop-mode-package"
              >
                <button
                  type="button"
                  class="touch-hit flex size-8 shrink-0 items-center justify-center rounded-full border-2"
                  :class="
                    packageDone(shipment)
                      ? 'border-success bg-success text-white'
                      : 'border-muted-foreground/40'
                  "
                  :aria-pressed="packageDone(shipment)"
                  :aria-label="
                    packageDone(shipment)
                      ? `${shipment.title} zurücknehmen`
                      : group.key === 'pickups'
                        ? `${shipment.title} abgeholt`
                        : `${shipment.title} abgegeben`
                  "
                  :disabled="!online || busyPackage === shipment.id"
                  :title="online ? undefined : 'braucht Empfang'"
                  @click="togglePackage(shipment)"
                >
                  <PackageCheck v-if="packageDone(shipment)" class="size-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="min-w-0 flex-1 text-left"
                  @click="openShipment(shipment.id)"
                >
                  <span
                    class="block break-words text-base"
                    :class="packageDone(shipment) ? 'text-muted-foreground line-through' : ''"
                  >
                    {{ shipment.title }}
                  </span>
                  <span
                    v-if="packageLine(shipment)"
                    class="block text-xs"
                    :class="shipment.isLate ? 'text-destructive' : 'text-muted-foreground'"
                  >
                    {{ packageLine(shipment) }}
                  </span>
                </button>
              </div>
            </Card>
          </template>
        </div>
        <p v-if="!online" class="text-xs text-muted-foreground">Pakete abhaken braucht Empfang.</p>
      </section>

      <!-- An einem Ort mit nur Aufgaben (Waschstrasse) keine leere Einkaufsliste. -->
      <section
        v-if="placeTasks.length === 0 || openItems.length > 0 || basketItems.length > 0"
        class="space-y-1.5"
      >
        <h2 class="text-sm font-semibold">
          Einkaufsliste
          <span class="font-normal text-muted-foreground">· {{ openItems.length }}</span>
        </h2>
        <Card v-if="openItems.length > 0" class="overflow-hidden">
          <ItemRow
            v-for="item in openItems"
            :key="item.id"
            :item="item"
            large
            plain
            @toggle="tickItem(item)"
          />
        </Card>
        <div v-else class="flex flex-col items-center gap-2 py-8 text-center text-muted-foreground">
          <ShoppingBasket class="size-8" aria-hidden="true" />
          <p class="text-sm">
            {{ basketItems.length > 0 ? 'Alles im Korb.' : 'Hier ist nichts zu besorgen.' }}
          </p>
        </div>
      </section>

      <section v-if="basketItems.length > 0" class="space-y-1.5" data-testid="shop-mode-basket">
        <h2 class="text-sm font-semibold">
          Im Korb
          <span class="font-normal text-muted-foreground">· {{ basketItems.length }}</span>
        </h2>
        <Card class="overflow-hidden">
          <ItemRow
            v-for="item in basketItems"
            :key="item.id"
            :item="item"
            large
            plain
            :waiting="waitingIds.has(item.id)"
            @toggle="untickItem(item)"
          />
        </Card>
        <p class="text-xs text-muted-foreground">Antippen nimmt den Haken zurück.</p>
      </section>

      <p
        v-if="mode.data.value.task"
        class="flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <MapPin class="size-3" aria-hidden="true" />
        Gang: {{ mode.data.value.task.title }}
      </p>
    </template>

    <TaskDialog :open="Boolean(editing)" :task="editing" @close="editing = null" />

    <!-- Unten fest, damit der Abschluss mit dem Daumen erreichbar bleibt. -->
    <div
      v-if="mode.data.value"
      class="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur md:bottom-0"
    >
      <div class="space-y-2">
        <div
          v-if="asking || blocked"
          ref="question"
          class="rounded-lg border bg-card p-3 text-sm"
          role="alertdialog"
          aria-live="assertive"
          aria-label="Einkauf abschliessen"
          :aria-describedby="questionTextId"
        >
          <p v-if="blocked" :id="questionTextId">{{ blocked.message }}</p>
          <p v-else :id="questionTextId">
            {{
              uncheckedPackages === 1
                ? '1 Paket nicht abgehakt'
                : `${uncheckedPackages} Pakete nicht abgehakt`
            }}
            – trotzdem als {{ uncheckedVerb }} markieren?
          </p>
          <div v-if="blocked" class="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" @click="blocked = null">Abbrechen</Button>
            <Button size="sm" variant="outline" @click="complete(blocked.taskId, true)">
              {{ blocked.confirm }}
            </Button>
          </div>
          <div v-else class="mt-2 flex justify-end gap-2">
            <Button variant="ghost" size="sm" @click="asking = false">Nein</Button>
            <Button size="sm" @click="finish">Ja</Button>
          </div>
        </div>
        <Button
          v-else
          class="h-12 w-full text-base"
          :disabled="!online && Boolean(mode.data.value.task)"
          :loading="finishing"
          data-testid="finish-trip"
          @click="finish"
        >
          {{ mode.data.value.task ? 'Einkauf abschliessen' : 'Fertig' }}
        </Button>
        <p v-if="!online && mode.data.value.task" class="text-center text-xs text-muted-foreground">
          braucht Empfang
        </p>
      </div>
    </div>
  </div>
</template>
