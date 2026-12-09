<script setup lang="ts">
import type { TagDto } from '@planner/shared'
import {
  Bell,
  CalendarDays,
  CircleCheck,
  LogOut,
  Menu,
  Mic,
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
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { useCurrentWorkspace, usePendingCount, useTags, useUnreadCount } from '@/api/queries'
import NoticeToasts from '@/components/automation/NoticeToasts.vue'
import PendingEventHost from '@/components/automation/PendingEventHost.vue'
import DictationDialog from '@/components/dictation/DictationDialog.vue'
import NewEntryDialog from '@/components/layout/NewEntryDialog.vue'
import QuickCapture from '@/components/layout/QuickCapture.vue'
import ProcurementDialogHost from '@/components/procurement/ProcurementDialogHost.vue'
import Button from '@/components/ui/Button.vue'
import { provideDictation } from '@/composables/useDictation'
import { dictationSurfaceOpen, openDictation } from '@/composables/useDictationSurface'
import { useModalFocus } from '@/composables/useModalFocus'
import { useNewEntry } from '@/composables/useNewEntry'
import { useServerEvents } from '@/composables/useServerEvents'
import { clearBaskets } from '@/composables/shopBaskets'
import { resetTickSession } from '@/composables/useItemTicks'
import { useViewPreference } from '@/composables/useViewPreference'
import { clearTicks } from '@/lib/offline-ticks'
import { dictationTabVisible } from '@/lib/quick-capture'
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
// auch wenn weder Blatt noch Dialog offen sind (Stufe 2).
const dictation = provideDictation()

/**
 * Der Eintrag «Diktat» in der Seitenleiste (ab `md`; Tablet und Computer,
 * `docs/spec-diktat-geraete-stufe2.md`, A.1): öffnet den Dialog. Sichtbar wie
 * der Reiter der Schnellerfassung, nur ohne zuletzt gewählten Reiter: Während
 * der Stand lädt, bleibt er verborgen, ausser es gibt Text oder Karten. Der
 * Punkt heisst wie am runden Knopf «bereit zur Prüfung». Kein Tastenkürzel.
 */
const dictationEntryVisible = computed(() =>
  dictationTabVisible({
    enabled: dictation.status.data.value?.enabled,
    hasCards: dictation.hasCards.value,
    hasText: dictation.hasText.value,
    statusPending: dictation.status.isPending.value,
    statusFailed: dictation.status.isError.value,
    lastMode: '',
  }),
)

// Termin-Vorschläge, die auf einen Menschen warten — das Abzeichen.
const pendingCount = usePendingCount()
// Ungelesene Benachrichtigungen — die Glocke.
const unreadCount = useUnreadCount()
const unread = computed(() => unreadCount.data.value?.unread ?? 0)
const pending = computed(() => pendingCount.data.value?.open ?? 0)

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

const tags = useTags()
const tagList = computed(() => tags.data.value ?? [])

/** Der Bereich, in dem man sich gerade befindet — oder der zuletzt benutzte. */
const currentArea = computed<Area>(() => route.meta.art ?? 'aufgaben')
const currentAreaLabel = computed(() => AREA_LABELS[currentArea.value])
// Nur innerhalb eines Bereichs bedeutet `?tag=` einen Filter; auf „Heute"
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
 * Ansichten), hat aber mehrere Routen: Liste, Sendungen und Ladenmodus
 * heissen alle `besorgen…`.
 */
const isProcurementActive = computed(
  () => typeof route.name === 'string' && route.name.startsWith('besorgen'),
)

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

      <!-- Diktat zuoberst, nur ab md: Auf dem Telefon ist es ein Reiter der Schnellerfassung. -->
      <div v-if="dictationEntryVisible" class="hidden md:block md:px-2 md:pb-0.5">
        <button
          type="button"
          class="hidden w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm md:flex"
          :class="
            dictationSurfaceOpen
              ? 'bg-accent font-medium text-foreground'
              : 'text-muted-foreground hover:bg-accent/60'
          "
          aria-haspopup="dialog"
          data-dictation-entry
          :aria-label="dictation.hasCards.value ? 'Diktat, bereit zur Prüfung' : 'Diktat'"
          @click="openDictation"
        >
          <Mic class="size-4 shrink-0" aria-hidden="true" />
          Diktat
          <!-- Eine offene Prüfliste wartet. -->
          <span
            v-if="dictation.hasCards.value"
            class="ml-auto size-2.5 shrink-0 rounded-full bg-destructive"
            aria-hidden="true"
          />
        </button>
      </div>

      <nav class="flex justify-around md:block md:space-y-0.5 md:px-2" aria-label="Bereiche">
        <RouterLink
          :to="{ name: 'heute' }"
          class="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs md:min-h-0 md:flex-none md:flex-row md:justify-start md:gap-2.5 md:rounded-md md:px-3 md:py-2 md:text-sm"
          :class="
            route.name === 'heute'
              ? 'text-foreground md:bg-accent md:font-medium'
              : 'text-muted-foreground md:hover:bg-accent/60'
          "
          :aria-current="route.name === 'heute' ? 'page' : undefined"
        >
          <Sun class="size-5 shrink-0 md:size-4" aria-hidden="true" />
          Heute
        </RouterLink>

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

        <!-- Besorgen: Einkaufsliste und Sendungen. Unterwegs gebraucht wie
             kaum etwas sonst — deshalb in der Bodenleiste, wo vorher die Suche
             stand (sie ist jetzt die Lupe in der Kopfzeile). -->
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

        <!-- Nur auf dem Telefon: alles Übrige. Auf breiten Bildschirmen steht
             es unten in der Seitenleiste. -->
        <button
          type="button"
          class="relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs text-muted-foreground md:hidden"
          :aria-expanded="showMore"
          aria-controls="mehr-blatt"
          @click="showMore = true"
        >
          <Menu class="size-5 shrink-0" aria-hidden="true" />
          Mehr
          <span
            v-if="pending > 0"
            class="absolute right-[calc(50%-1rem)] top-1.5 size-2 rounded-full bg-primary"
            :aria-label="`${pending} Termin-Vorschläge warten`"
          />
        </button>
      </nav>

      <!-- Tags nur auf breiten Bildschirmen: mobil filtert man in der Liste -->
      <div class="hidden md:mt-6 md:block md:px-2">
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
      class="order-1 min-w-0 flex-1 max-md:pb-[calc(4rem+env(safe-area-inset-bottom))] md:order-2"
    >
      <!-- Kopfzeile nur auf dem Telefon: Titel und Glocke. -->
      <header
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
          <RouterLink
            v-for="entry in [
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

    <!-- Schnellerfassung auf dem Telefon. -->
    <QuickCapture />
    <!-- Das Diktat ab md (Tablet, Computer): ein Dialog in der Mitte. Nicht
         teleportiert; die Details-Dialoge der Prüfliste liegen darüber. -->
    <DictationDialog />

    <!-- «Neu erfassen» aus dem Knopf «+ Neu» der Kopfzeilen. Vor dem Wirt der
         Besorgen-Dialoge: was man daraus öffnet (etwa eine verknüpfte
         Sendung), liegt darüber. -->
    <NewEntryDialog
      v-if="newEntry"
      :key="newEntry.id"
      :initial-kind="newEntry.kind"
      :context="newEntry.context"
      @close="closeNewEntry"
    />

    <!-- Sendung und Artikel öffnen sich von überall (Heute, Kalender,
         Benachrichtigungen, Aufgabendialog) — gezeigt werden sie einmal hier.
         Nach den Ansichten eingehängt, damit sie über deren Dialogen liegen. -->
    <ProcurementDialogHost />

    <!-- Termin-Vorschläge, die der Server genau diesem Tab vorlegt. -->
    <PendingEventHost />
    <!-- Hinweise aus Regeln — nichts wird versendet, sie erscheinen hier. -->
    <NoticeToasts />
  </div>
</template>
