<script setup lang="ts">
import type { TagDto } from '@planner/shared'
import {
  Bell,
  CalendarDays,
  CircleCheck,
  ListChecks,
  LogOut,
  Menu,
  Package,
  Pencil,
  Search,
  Settings,
  ShoppingBasket,
  Sun,
  Inbox,
  Trash2,
  UserPlus,
  Workflow,
  X,
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import {
  useCompletenessSummary,
  useCurrentWorkspace,
  usePendingCount,
  useTags,
  useUnreadCount,
} from '@/api/queries'
import { useQueryClient } from '@tanstack/vue-query'
import NoticeToasts from '@/components/automation/NoticeToasts.vue'
import CompletenessDialog from '@/components/completeness/CompletenessDialog.vue'
import PendingEventHost from '@/components/automation/PendingEventHost.vue'
import CaptureButton from '@/components/layout/CaptureButton.vue'
import NewEntryDialog from '@/components/layout/NewEntryDialog.vue'
import ProcurementDialogHost from '@/components/procurement/ProcurementDialogHost.vue'
import Button from '@/components/ui/Button.vue'
import { provideDictation } from '@/composables/useDictation'
import { useModalFocus } from '@/composables/useModalFocus'
import { configureNewEntry, useNewEntry } from '@/composables/useNewEntry'
import {
  configureCompleteness,
  msUntilAfterMidnight,
  refreshCompleteness,
  useCompletenessDialog,
} from '@/composables/useCompleteness'
import { useServerEvents } from '@/composables/useServerEvents'
import { clearBaskets } from '@/composables/shopBaskets'
import { resetTickSession } from '@/composables/useItemTicks'
import { useViewPreference } from '@/composables/useViewPreference'
import { countLabel } from '@/lib/completeness'
import { TAGS_ENABLED } from '@/lib/features'
import { clearTicks } from '@/lib/offline-ticks'
import { AREAS, AREA_LABELS, type Area } from '@/router/routes'
import { useSessionStore } from '@/stores/session'

/**
 * Gerüst der angemeldeten Anwendung.
 *
 * Die Seitenleiste trägt die erste Ordnungsachse: **Aufgaben und Termine sind
 * zwei gleichwertige Bereiche**, nicht zwei Darstellungen desselben. Darunter
 * stehen die Tags des Mandanten — sie schränken den gerade benutzten Bereich
 * ein. Welche Darstellung man darin sieht — Liste, Kanban, Kalender —
 * entscheidet der Umschalter in der Inhaltskopfzeile.
 *
 * Auf schmalen Bildschirmen wird die Leiste zur Bottom-Navigation, weil eine
 * eingeklappte Seitenleiste dort nur im Weg ist.
 */
const session = useSessionStore()
const router = useRouter()
const route = useRoute()
const preference = useViewPreference()

// Die Live-Verbindung lebt so lange wie die angemeldete Oberfläche.
useServerEvents()

// Das Diktat lebt ebenso lange: Seine Warteschlange sendet wartende Texte,
// auch wenn «Neu erfassen» nicht offen ist (Stufe 2). Einen eigenen Eintrag
// «Diktat» in der Seitenleiste gibt es nicht mehr: Es ist eine Art von «Neu
// erfassen» (`docs/spec-erfassen.md`); der Punkt «bereit zur Prüfung» steht
// am «+ Neu» und am runden Knopf.
const dictation = provideDictation()

// Termin-Vorschläge, die auf einen Menschen warten — das Abzeichen.
const pendingCount = usePendingCount()
// Ungelesene Benachrichtigungen — die Glocke.
const unreadCount = useUnreadCount()
const unread = computed(() => unreadCount.data.value?.unread ?? 0)
const pending = computed(() => pendingCount.data.value?.open ?? 0)

/*
 * Vervollständigen (Entwurf Orte, 2.3 und 7.8): die Zahl grau in der
 * Seitenleiste unter «Aktuell» und im «Mehr» (bei 0 nicht da). Ein Tipp öffnet
 * am Computer das Fenster, auf dem Handy die Seite. Die Zahl lädt bei
 * Änderungen (gedrosselt), beim Zurückkehren, alle 15 Minuten und kurz nach
 * Mitternacht (zeitabhängige Wechsel melden sich nicht von selbst).
 */
const completenessSummary = useCompletenessSummary()
const incomplete = computed(() => completenessSummary.data.value?.count ?? 0)
const { request: completeness, openCompleteness, closeCompleteness } = useCompletenessDialog()
const unconfigureCompleteness = configureCompleteness((location) => void router.push(location))
onBeforeUnmount(unconfigureCompleteness)
watch(() => route.fullPath, closeCompleteness)
onBeforeUnmount(closeCompleteness)
const queryClient = useQueryClient()
let midnightTimer: ReturnType<typeof setTimeout> | null = null
function scheduleMidnight(): void {
  midnightTimer = setTimeout(() => {
    refreshCompleteness(queryClient)
    scheduleMidnight()
  }, msUntilAfterMidnight())
}
onMounted(scheduleMidnight)
onBeforeUnmount(() => {
  if (midnightTimer) clearTimeout(midnightTimer)
})

// Der Name des Mandanten steht oben: er sagt, in welchem Datenbereich man
// gerade arbeitet — auch wenn es heute nur einen gibt.
const workspace = useCurrentWorkspace()
const workspaceName = computed(() => workspace.data.value?.name ?? '')

/**
 * Das Fenster «Neu erfassen» (Knopf «+ Neu» in den Kopfzeilen). Ein
 * Seitenwechsel (Zurück im Browser, Zurück-Geste) schliesst es, wie früher,
 * als die Dialoge noch in der Ansicht hingen: sonst legte es weiter mit dem
 * Tag-Filter oder Kalendertag der verlassenen Seite an. Der Zustand ist
 * modulweit; beim Aushängen der Shell (Abmelden, abgelaufene Sitzung) wird
 * er geleert, damit er nach dem Anmelden nicht wieder aufgeht.
 */
const { request: newEntry, closeNewEntry } = useNewEntry()
watch(() => route.fullPath, closeNewEntry)
onBeforeUnmount(closeNewEntry)

/*
 * Auf dem Handy ist «Neu erfassen» die Seite `/erfassen` (`docs/spec-erfassen.md`,
 * 5.3): `useNewEntry` navigiert über diese Umgebung, ohne den Router selbst zu
 * laden. Die Seite wird nach dem Einhängen vorgeladen, damit der erste Tipp
 * auf den runden Knopf nicht auf das Nachladen wartet.
 */
const unconfigureNewEntry = configureNewEntry({
  navigate: (location) => void router.push(location),
  dictationHasCards: () => dictation.hasCards.value,
  dictationAvailable: () =>
    dictation.status.data.value?.enabled !== false ||
    dictation.hasCards.value ||
    dictation.hasText.value,
})
onBeforeUnmount(unconfigureNewEntry)
onMounted(() => {
  void import('@/views/CaptureView.vue')
})

/**
 * Seite ohne Bodenleiste, runden Knopf und Telefon-Kopfzeile (`/erfassen`):
 * Ab `md` bleibt die Seitenleiste.
 */
const fullPage = computed(() => route.meta.vollseite === true)

/**
 * „Mehr" auf dem Telefon: alles, was nicht in die Bodenleiste passt — und dort
 * bisher schlicht fehlte (Zu bestätigen, Automatisierung, Papierkorb,
 * Einstellungen, Abmelden). Ein Wechsel der Seite schliesst das Blatt.
 */
const showMore = ref(false)
/** Das Blatt schloss wegen eines Seitenwechsels: dann den Fokus nicht zurück auf «Mehr». */
let closedByNavigation = false
watch(
  () => route.fullPath,
  () => {
    closedByNavigation = showMore.value
    showMore.value = false
  },
)
/*
 * Fokus ins Blatt beim Öffnen, Tab im Kreis, beim Schliessen zurück auf
 * «Mehr» (auf dem Telefon bekommt der Knopf beim Tippen selbst keinen Fokus).
 */
const moreSheet = ref<HTMLElement | null>(null)
useModalFocus(moreSheet, {
  returnFocus: () => {
    const wanted = !closedByNavigation
    closedByNavigation = false
    return wanted
  },
  returnFallback: () => document.querySelector<HTMLElement>('[aria-controls="mehr-blatt"]'),
})

/**
 * Ein Zeichen je Bereich.
 *
 * Bewusst echte Symbole statt Schriftzeichen wie ☀ oder ▦: die stellt jedes
 * Betriebssystem anders dar, und in der Bodenleiste des Telefons — wo unter
 * dem Zeichen nur ein sehr kleiner Text steht — trägt es den Eintrag fast
 * allein. Der Haken steht für die Aufgabe, das Kalenderblatt für den Termin.
 */
const AREA_ICONS = { aufgaben: CircleCheck, termine: CalendarDays }

// Ohne sichtbare Tags fragt die Seitenleiste nicht selbst nach; die Liste lädt
// trotzdem, weil das Diktat sie braucht (`useDictation`).
const tags = useTags(TAGS_ENABLED)
const tagList = computed(() => tags.data.value ?? [])

/** Der Bereich, in dem man sich gerade befindet — oder der zuletzt benutzte. */
const currentArea = computed<Area>(() => route.meta.art ?? 'aufgaben')
const currentAreaLabel = computed(() => AREA_LABELS[currentArea.value])
// Nur innerhalb eines Bereichs bedeutet `?tag=` einen Filter; auf „Aktuell"
// oder in den Einstellungen wäre ein markierter Tag eine Falschaussage.
const activeTagId = computed(() =>
  route.meta.art && typeof route.query.tag === 'string' ? route.query.tag : '',
)

/** Die Zahl neben dem Tag zählt, was man im Bereich auch zu sehen bekommt. */
function countIn(tag: TagDto): number {
  return currentArea.value === 'termine' ? tag.eventCount : tag.taskCount
}

/**
 * Ein Tag öffnet sich im gerade benutzten Bereich und dessen Ansicht.
 *
 * Wie ein Bereichswechsel setzt er den übrigen Filter zurück: wer auf
 * „Haushalt" klickt, will alles mit „Haushalt" sehen, nicht die Schnittmenge
 * mit einer alten Suche. Der schon aktive Tag hebt nur sich selbst auf — alles
 * andere in der Adresse bleibt, so ist der Klick ein echtes Umschalten.
 */
function tagTarget(tagId: string) {
  const name =
    route.meta.art === currentArea.value && typeof route.name === 'string'
      ? route.name
      : preference.routeNameFor(currentArea.value)
  if (isTagActive(tagId)) {
    const { tag: _aufgehoben, ...rest } = route.query
    return { name, query: rest }
  }
  return { name, query: { tag: tagId } }
}

/**
 * Bereich und Tag sind zwei Markierungen, nicht eine.
 *
 * Ein Tag hat keine Untereinträge je Bereich; nähme er dem Bereich die
 * Markierung weg, sähe man nicht mehr, ob man gerade Aufgaben oder Termine
 * filtert. Der Bereich bleibt deshalb die Seite (`aria-current="page"`), der
 * Tag ist der Filter darin.
 */
function isAreaActive(area: Area): boolean {
  return route.meta.art === area
}
function isTagActive(tagId: string): boolean {
  return activeTagId.value === tagId
}

/**
 * Besorgen ist kein Bereich im Sinne von `AREAS` (keine Tags, keine
 * Ansichten), hat aber zwei Routen: Liste und Ladenmodus heissen beide
 * `besorgen…`.
 */
const isProcurementActive = computed(
  () => typeof route.name === 'string' && route.name.startsWith('besorgen'),
)

/**
 * Sendungen: seit 22.12.2026 ein eigener Bereich (vorher ein Reiter von
 * Besorgen). Am Computer ein Eintrag in der Seitenleiste neben «Besorgen»;
 * auf dem Handy bleibt die Bodenleiste, wie sie ist, und «Sendungen» steht
 * im «Mehr». Dort markiert sich «Mehr» selbst, solange man in den Sendungen
 * ist, sonst stünde in der Bodenleiste nichts als aktuell da.
 */
const isShipmentsActive = computed(() => route.name === 'sendungen')

async function logout(): Promise<void> {
  // Wartende Offline-Haken gehören zur Sitzung: sie dürfen weder in die
  // nächste Anmeldung (vielleicht ein anderer Mensch) wandern noch dort
  // nachgeschickt werden. Scheitert das Leeren, wird trotzdem abgemeldet.
  // Dasselbe gilt für «Im Korb» und den Zähler wartender Haken im Speicher.
  clearBaskets()
  resetTickSession()
  try {
    await clearTicks()
  } catch {
    // bewusst still — Abmelden geht vor
  }
  await session.logout()
  await router.push({ name: 'anmelden' })
}
</script>

<template>
  <div class="flex min-h-dvh flex-col md:flex-row">
    <!-- Seitenleiste: ab md links, darunter unten als Navigationsleiste -->
    <aside
      class="order-2 border-t bg-card max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:pb-[env(safe-area-inset-bottom)] md:order-1 md:sticky md:top-0 md:h-dvh md:w-64 md:shrink-0 md:overflow-y-auto md:border-r md:border-t-0"
      :class="fullPage && 'max-md:hidden'"
    >
      <div class="hidden items-start justify-between gap-2 px-4 py-5 md:flex">
        <div class="min-w-0">
          <RouterLink to="/" class="text-lg font-semibold tracking-tight">Planner</RouterLink>
          <p
            v-if="workspaceName"
            class="mt-0.5 truncate text-sm font-medium"
            :title="`Mandant ${workspaceName}`"
            data-testid="workspace-name"
          >
            {{ workspaceName }}
          </p>
          <p class="truncate text-xs text-muted-foreground">
            {{ session.user?.displayName }}
          </p>
        </div>
        <RouterLink
          :to="{ name: 'benachrichtigungen' }"
          class="relative mt-0.5 rounded-md p-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          :aria-label="
            unread > 0 ? `Benachrichtigungen, ${unread} ungelesen` : 'Benachrichtigungen'
          "
        >
          <Bell class="size-5" aria-hidden="true" />
          <span
            v-if="unread > 0"
            class="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 tabular-nums text-primary-foreground"
            data-testid="unread-badge"
          >
            {{ unread > 99 ? '99+' : unread }}
          </span>
        </RouterLink>
      </div>

      <nav class="flex justify-around md:block md:space-y-0.5 md:px-2" aria-label="Bereiche">
        <RouterLink
          :to="{ name: 'aktuell' }"
          class="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs md:min-h-0 md:flex-none md:flex-row md:justify-start md:gap-2.5 md:rounded-md md:px-3 md:py-2 md:text-sm"
          :class="
            route.name === 'aktuell'
              ? 'text-foreground md:bg-accent md:font-medium'
              : 'text-muted-foreground md:hover:bg-accent/60'
          "
          :aria-current="route.name === 'aktuell' ? 'page' : undefined"
        >
          <Sun class="size-5 shrink-0 md:size-4" aria-hidden="true" />
          Aktuell
        </RouterLink>

        <!-- Vervollständigen: nur in der Seitenleiste (auf dem Handy im «Mehr»),
             die Zahl grau, bei 0 verschwindet der Eintrag. -->
        <button
          v-if="incomplete > 0"
          type="button"
          class="hidden w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent/60 md:flex"
          :aria-label="`Vervollständigen, ${countLabel(incomplete)}`"
          data-testid="completeness-nav"
          @click="openCompleteness"
        >
          <ListChecks class="size-4 shrink-0" aria-hidden="true" />
          Vervollständigen
          <span class="ml-auto text-xs tabular-nums">{{ incomplete }}</span>
        </button>

        <!-- Aufgaben und Termine: die eigentliche Unterteilung. Ohne Filter —
             eingeschränkt auf einen Tag wird über die Liste darunter. -->
        <RouterLink
          v-for="area in AREAS"
          :key="area"
          :to="{ name: preference.routeNameFor(area) }"
          :title="`Alle ${AREA_LABELS[area]}`"
          class="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs md:min-h-0 md:flex-none md:flex-row md:justify-start md:gap-2.5 md:rounded-md md:px-3 md:py-2 md:text-sm"
          :class="
            isAreaActive(area)
              ? 'text-foreground md:bg-accent md:font-medium'
              : 'text-muted-foreground md:hover:bg-accent/60'
          "
          :aria-current="isAreaActive(area) ? 'page' : undefined"
        >
          <component :is="AREA_ICONS[area]" class="size-5 shrink-0 md:size-4" aria-hidden="true" />
          {{ AREA_LABELS[area] }}
        </RouterLink>

        <!-- Besorgen: die Einkaufsliste. Unterwegs gebraucht wie kaum etwas
             sonst — deshalb in der Bodenleiste, wo vorher die Suche stand (sie
             ist jetzt die Lupe in der Kopfzeile). -->
        <RouterLink
          :to="{ name: 'besorgen' }"
          class="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs md:min-h-0 md:flex-none md:flex-row md:justify-start md:gap-2.5 md:rounded-md md:px-3 md:py-2 md:text-sm"
          :class="
            isProcurementActive
              ? 'text-foreground md:bg-accent md:font-medium'
              : 'text-muted-foreground md:hover:bg-accent/60'
          "
          :aria-current="isProcurementActive ? 'page' : undefined"
        >
          <ShoppingBasket class="size-5 shrink-0 md:size-4" aria-hidden="true" />
          Besorgen
        </RouterLink>

        <!-- Sendungen: eigener Bereich, am Computer neben Besorgen. Auf dem
             Telefon nicht in der Bodenleiste (sie hätte sonst sechs Plätze),
             sondern im «Mehr». -->
        <RouterLink
          :to="{ name: 'sendungen' }"
          class="hidden items-center gap-2.5 rounded-md px-3 py-2 text-sm md:flex"
          :class="
            isShipmentsActive
              ? 'bg-accent font-medium text-foreground'
              : 'text-muted-foreground hover:bg-accent/60'
          "
          :aria-current="isShipmentsActive ? 'page' : undefined"
          data-testid="shipments-nav"
        >
          <Package class="size-4 shrink-0" aria-hidden="true" />
          Sendungen
        </RouterLink>

        <!-- Nur auf dem Telefon: alles Übrige. Auf breiten Bildschirmen steht
             es unten in der Seitenleiste. -->
        <button
          type="button"
          class="relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs md:hidden"
          :class="isShipmentsActive ? 'text-foreground' : 'text-muted-foreground'"
          :aria-expanded="showMore"
          aria-controls="mehr-blatt"
          @click="showMore = true"
        >
          <Menu class="size-5 shrink-0" aria-hidden="true" />
          Mehr
          <!-- Nicht nur farblich: Bildschirmleser hören, dass man gerade dort ist. -->
          <span v-if="isShipmentsActive" class="sr-only">(aktuell: Sendungen)</span>
          <span
            v-if="pending > 0"
            class="absolute right-[calc(50%-1rem)] top-1.5 size-2 rounded-full bg-primary"
            :aria-label="`${pending} Termin-Vorschläge warten`"
          />
        </button>
      </nav>

      <!-- Tags nur auf breiten Bildschirmen: mobil filtert man in der Liste.
           Zurzeit ganz ausgeblendet (`lib/features.ts`). -->
      <div v-if="TAGS_ENABLED" class="hidden md:mt-6 md:block md:px-2">
        <div class="flex items-center justify-between px-3 pb-1">
          <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">Tags</h2>
          <!-- Stift statt Zahnrad: das Zahnrad steht weiter unten für die
               Einstellungen der Anwendung und kann nicht zweierlei heissen. -->
          <RouterLink
            :to="{ name: 'einstellungen', hash: '#tags' }"
            class="text-muted-foreground hover:text-foreground"
            aria-label="Tags verwalten"
            title="Tags verwalten"
          >
            <Pencil class="size-3.5" aria-hidden="true" />
          </RouterLink>
        </div>

        <p
          v-if="tags.isSuccess.value && !tagList.length"
          class="px-3 py-1 text-xs text-muted-foreground"
        >
          Noch keine Tags.
          <RouterLink
            :to="{ name: 'einstellungen', hash: '#tags' }"
            class="underline underline-offset-2 hover:text-foreground"
          >
            Anlegen
          </RouterLink>
        </p>

        <RouterLink
          v-for="tag in tagList"
          :key="tag.id"
          :to="tagTarget(tag.id)"
          :title="
            isTagActive(tag.id)
              ? `Filter „${tag.name}“ aufheben`
              : `${currentAreaLabel} mit „${tag.name}“`
          "
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm"
          :class="isTagActive(tag.id) ? 'bg-accent font-medium' : 'hover:bg-accent/60'"
          :aria-current="isTagActive(tag.id) ? 'true' : undefined"
        >
          <span
            class="size-2.5 shrink-0 rounded-full"
            :style="{ backgroundColor: tag.color }"
            aria-hidden="true"
          />
          <span class="truncate">{{ tag.name }}</span>
          <span
            v-if="countIn(tag) > 0"
            class="ml-auto text-xs tabular-nums text-muted-foreground"
            :title="`${countIn(tag)} ${currentAreaLabel} mit diesem Tag`"
          >
            {{ countIn(tag) }}
          </span>
        </RouterLink>
      </div>

      <div class="mt-6 hidden px-2 pb-4 md:block">
        <RouterLink
          :to="{ name: 'benachrichtigungen' }"
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60"
        >
          <Bell class="size-4 shrink-0" aria-hidden="true" />
          Benachrichtigungen
          <span
            v-if="unread > 0"
            class="ml-auto rounded-full bg-primary px-1.5 text-xs tabular-nums text-primary-foreground"
          >
            {{ unread }}
          </span>
        </RouterLink>
        <RouterLink
          :to="{ name: 'bestaetigen' }"
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60"
        >
          <Inbox class="size-4 shrink-0" aria-hidden="true" />
          Zu bestätigen
          <span
            v-if="(pendingCount.data.value?.open ?? 0) > 0"
            class="ml-auto rounded-full bg-primary px-1.5 text-xs tabular-nums text-primary-foreground"
            :title="`${pendingCount.data.value?.open} Termin-Vorschläge warten`"
            data-testid="pending-badge"
          >
            {{ pendingCount.data.value?.open }}
          </span>
        </RouterLink>
        <RouterLink
          :to="{ name: 'automatisierung-regeln' }"
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60"
        >
          <Workflow class="size-4 shrink-0" aria-hidden="true" />
          Automatisierung
        </RouterLink>
        <RouterLink
          :to="{ name: 'papierkorb' }"
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60"
        >
          <Trash2 class="size-4 shrink-0" aria-hidden="true" />
          Papierkorb
        </RouterLink>
        <RouterLink
          :to="{ name: 'einstellungen' }"
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60"
        >
          <Settings class="size-4 shrink-0" aria-hidden="true" />
          Einstellungen
        </RouterLink>
        <RouterLink
          :to="{ name: 'einladungen' }"
          class="flex items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent/60"
        >
          <UserPlus class="size-4 shrink-0" aria-hidden="true" />
          Einladungen
        </RouterLink>
        <Button
          variant="ghost"
          size="sm"
          class="mt-1 w-full justify-start gap-2.5 px-3 text-muted-foreground"
          @click="logout"
        >
          <LogOut class="size-4 shrink-0" aria-hidden="true" />
          Abmelden
        </Button>
      </div>
    </aside>

    <main
      class="order-1 min-w-0 flex-1 md:order-2"
      :class="!fullPage && 'max-md:pb-[calc(4rem+env(safe-area-inset-bottom))]'"
    >
      <!-- Kopfzeile nur auf dem Telefon: Titel und Glocke (nicht auf «Neu erfassen»). -->
      <header
        v-if="!fullPage"
        class="sticky top-0 z-30 flex items-center justify-between gap-2 border-b bg-background/95 px-4 py-1.5 backdrop-blur md:hidden"
      >
        <!-- Der Name der Anwendung, nicht der Seite: die Seite nennt sich selbst. -->
        <RouterLink to="/" class="font-semibold tracking-tight">Planner</RouterLink>
        <div class="-mr-2 flex items-center">
          <!-- Die Suche als Lupe: in der Bodenleiste steht jetzt Besorgen. -->
          <RouterLink
            :to="{ name: 'suche' }"
            class="flex size-11 items-center justify-center rounded-md"
            :class="route.name === 'suche' ? 'text-foreground' : 'text-muted-foreground'"
            aria-label="Suche"
            :aria-current="route.name === 'suche' ? 'page' : undefined"
          >
            <Search class="size-5" aria-hidden="true" />
          </RouterLink>
          <RouterLink
            :to="{ name: 'benachrichtigungen' }"
            class="relative flex size-11 items-center justify-center rounded-md text-muted-foreground"
            :aria-label="
              unread > 0 ? `Benachrichtigungen, ${unread} ungelesen` : 'Benachrichtigungen'
            "
          >
            <Bell class="size-5" aria-hidden="true" />
            <span
              v-if="unread > 0"
              class="absolute right-1.5 top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 tabular-nums text-primary-foreground"
            >
              {{ unread > 99 ? '99+' : unread }}
            </span>
          </RouterLink>
        </div>
      </header>
      <!--
        Der Schlüssel ist der Bereich, nicht die Route: Aufgaben- und
        Terminliste sind dieselbe Komponente. Ohne ihn würde Vue die Instanz
        beim Bereichswechsel wiederverwenden, der Filterzustand bliebe auf den
        alten Werten stehen und überschriebe die frische Adresse sofort wieder.
        Ein Wechsel Liste↔Kalender trifft ohnehin verschiedene Komponenten.
      -->
      <RouterView v-slot="{ Component }">
        <component :is="Component" :key="String(route.meta.art ?? route.name)" />
      </RouterView>
    </main>

    <!-- „Mehr" auf dem Telefon: ein Blatt von unten. -->
    <div
      v-if="showMore"
      id="mehr-blatt"
      ref="moreSheet"
      class="fixed inset-0 z-50 flex items-end bg-black/40 focus:outline-none md:hidden"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      aria-label="Mehr"
      @click.self="showMore = false"
    >
      <div
        class="w-full rounded-t-xl border-t bg-card px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 shadow-lg"
      >
        <div class="flex items-center justify-between px-3 py-2">
          <span class="truncate text-sm text-muted-foreground">
            <span v-if="workspaceName" class="font-medium text-foreground">
              {{ workspaceName }} ·
            </span>
            {{ session.user?.displayName }}
          </span>
          <button
            type="button"
            class="-mr-2 flex size-11 items-center justify-center rounded-md text-muted-foreground"
            aria-label="Schliessen"
            @click="showMore = false"
          >
            <X class="size-5" aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Weitere Bereiche">
          <!-- Vervollständigen: die Zahl grau (keine Mahnung), bei 0 nicht da. -->
          <RouterLink
            v-if="incomplete > 0"
            :to="{ name: 'vervollstaendigen' }"
            class="flex min-h-12 items-center gap-3 rounded-md px-3 text-base hover:bg-accent/60"
            data-testid="completeness-more"
          >
            <ListChecks class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            Vervollständigen
            <span class="ml-auto text-sm tabular-nums text-muted-foreground">
              {{ incomplete }}
            </span>
          </RouterLink>
          <RouterLink
            v-for="entry in [
              { name: 'sendungen', label: 'Sendungen', icon: Package, badge: 0 },
              {
                name: 'benachrichtigungen',
                label: 'Benachrichtigungen',
                icon: Bell,
                badge: unread,
              },
              { name: 'bestaetigen', label: 'Zu bestätigen', icon: Inbox, badge: pending },
              {
                name: 'automatisierung-regeln',
                label: 'Automatisierung',
                icon: Workflow,
                badge: 0,
              },
              { name: 'papierkorb', label: 'Papierkorb', icon: Trash2, badge: 0 },
              { name: 'einstellungen', label: 'Einstellungen', icon: Settings, badge: 0 },
              { name: 'einladungen', label: 'Einladungen', icon: UserPlus, badge: 0 },
            ]"
            :key="entry.name"
            :to="{ name: entry.name }"
            class="flex min-h-12 items-center gap-3 rounded-md px-3 text-base hover:bg-accent/60"
            :class="route.name === entry.name && 'bg-accent font-medium'"
            :aria-current="route.name === entry.name ? 'page' : undefined"
          >
            <component
              :is="entry.icon"
              class="size-5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            {{ entry.label }}
            <span
              v-if="entry.badge > 0"
              class="ml-auto rounded-full bg-primary px-2 text-sm tabular-nums text-primary-foreground"
            >
              {{ entry.badge }}
            </span>
          </RouterLink>
          <button
            type="button"
            class="flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-base text-muted-foreground hover:bg-accent/60"
            @click="logout"
          >
            <LogOut class="size-5 shrink-0" aria-hidden="true" />
            Abmelden
          </button>
        </nav>
      </div>
    </div>

    <!--
      Der runde Knopf auf dem Handy: führt auf «Neu erfassen». Nicht im
      Ladenmodus: dort liegt unten die feste Leiste mit «Einkauf
      abschliessen» und der Rückfrage «Ja/Nein» — der Knopf läge genau
      darüber und finge den Daumen ab. Nicht auf der Seite selbst.
    -->
    <CaptureButton v-if="route.name !== 'besorgen-laden' && !fullPage" />

    <!-- «Neu erfassen» ab md (Knopf «+ Neu» der Kopfzeilen, Meldung «Prüfen»).
         Vor dem Wirt der Besorgen-Dialoge: was man daraus öffnet (etwa eine
         verknüpfte Sendung), liegt darüber. Nicht teleportiert; die
         Details-Dialoge der Prüfliste liegen darüber. -->
    <NewEntryDialog v-if="newEntry" :key="newEntry.id" :request="newEntry" @close="closeNewEntry" />

    <!-- «Vervollständigen» ab md (Seitenleiste); auf dem Handy die Seite. Vor dem
         Wirt der Besorgen-Dialoge: ein Artikel öffnet sich darüber. -->
    <CompletenessDialog
      v-if="completeness"
      :key="completeness.id"
      :request="completeness"
      @close="closeCompleteness"
    />

    <!-- Sendung und Artikel öffnen sich von überall (Aktuell, Kalender,
         Benachrichtigungen, Aufgabendialog) — gezeigt werden sie einmal hier.
         Nach den Ansichten eingehängt, damit sie über deren Dialogen liegen. -->
    <ProcurementDialogHost />

    <!-- Termin-Vorschläge, die der Server genau diesem Tab vorlegt. -->
    <PendingEventHost />
    <!-- Hinweise aus Regeln — nichts wird versendet, sie erscheinen hier. -->
    <NoticeToasts />
  </div>
</template>
