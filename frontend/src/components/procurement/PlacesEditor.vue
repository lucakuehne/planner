<script setup lang="ts">
import type { PlaceSearchHitDto, ShopDto, ShopKind } from '@planner/shared'
import { ExternalLink, Globe, MapPin, Plus, Search, Trash2 } from 'lucide-vue-next'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useCreateShop, useDeleteShop, useShops, useUpdateShop } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import PlaceSearchHits from '@/components/place/PlaceSearchHits.vue'
import Input from '@/components/ui/Input.vue'
import { showNotice } from '@/composables/useNotices'
import { fieldsFromHit } from '@/lib/place-search'
import { mapsUrl, normalizeWebsite, PLACE_KIND_LABELS, websiteError } from '@/lib/places'

/**
 * Die Orte verwalten (bisher «Läden»; `docs/entwurf-orte-reihenfolge-nachfragen.md`,
 * 2.1 und 7.6): Name, Art (vor Ort oder online), Adresse mit «In Karten
 * öffnen», Website, übliche Dauer eines Einkaufs. In den Einstellungen und aus
 * Besorgen («Orte verwalten»).
 *
 * Beim neuen Ort sucht der Name in OpenStreetMap (`docs/spec-ortssuche.md`):
 * Ein Treffer füllt Name und Adresse. Beim Bearbeiten öffnet «Adresse suchen»
 * ein eigenes Suchfeld (das Adressfeld selbst speichert beim Verlassen und
 * sucht nicht); ein Treffer setzt die Adresse und speichert.
 *
 * Gespeichert wird je Zeile, sobald man sie verlässt — eine Liste mit einem
 * einzigen «Speichern» am Ende verlöre bei einem Namenskonflikt alle anderen
 * Änderungen mit.
 */
const shops = useShops()
const createShop = useCreateShop()
const updateShop = useUpdateShop()
const deleteShop = useDeleteShop()

interface Fields {
  name: string
  kind: ShopKind
  address: string
  website: string
  minutes: string
}

interface Draft extends Fields {
  error: string
  /** Die Serverwerte, aus denen der Entwurf entstand — zum Erkennen von Eingaben. */
  base: Fields
}

const drafts = reactive(new Map<string, Draft>())
const sorted = computed(() =>
  [...(shops.data.value ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'de-CH')),
)

function fieldsOf(shop: ShopDto): Fields {
  return {
    name: shop.name,
    kind: shop.kind,
    address: shop.address ?? '',
    website: shop.websiteUrl ?? '',
    minutes: shop.defaultMinutes === null ? '' : String(shop.defaultMinutes),
  }
}

function draftOf(shop: ShopDto): Draft {
  const base = fieldsOf(shop)
  return { ...base, error: '', base }
}

function isDirty(draft: Draft): boolean {
  return (Object.keys(draft.base) as Array<keyof Fields>).some(
    (key) => draft[key] !== draft.base[key],
  )
}

/*
 * Frische Serverdaten übernehmen — ausser für Zeilen, in denen man gerade
 * etwas eingibt oder einen Fehler korrigiert. Die Liste lädt oft neu (jeder
 * Haken ändert `openItemCount`); sonst spränge ein halb getippter Name auf
 * den alten Wert zurück, und das Verlassen speicherte nichts.
 */
watch(
  sorted,
  (list) => {
    for (const shop of list) {
      const current = drafts.get(shop.id)
      if (!current || (!current.error && !isDirty(current))) drafts.set(shop.id, draftOf(shop))
    }
  },
  { immediate: true },
)

/** Zeilen mit ihrem Entwurf — der `watch` oben legt ihn sofort an. */
const rows = computed(() =>
  sorted.value.flatMap((shop) => {
    const draft = drafts.get(shop.id)
    return draft ? [{ shop, draft }] : []
  }),
)

/**
 * Noch kein Online-Ort: einmal darauf hinweisen, dass Online-Shops sich als
 * «Online» markieren lassen (die Übernahme kennt nur PrepMyMeal).
 */
const HINT_KEY = 'planner.places-online-hint-dismissed'
const hintDismissed = ref(readHintDismissed())
const showOnlineHint = computed(
  () =>
    !hintDismissed.value &&
    sorted.value.length > 0 &&
    !sorted.value.some((shop) => shop.kind === 'ONLINE'),
)

function readHintDismissed(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1'
  } catch {
    return false
  }
}

function dismissHint(): void {
  hintDismissed.value = true
  try {
    localStorage.setItem(HINT_KEY, '1')
  } catch {
    // Ohne Speicher erscheint der Hinweis eben wieder.
  }
}

function parseMinutes(text: string): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  if (!Number.isInteger(value) || value < 5 || value > 1440) return undefined
  return value
}

/** Prüft die Felder; `null` bei Fehler (steht dann in `setError`). */
function bodyOf(
  fields: Fields,
  setError: (message: string) => void,
): {
  name: string
  kind: ShopKind
  address: string | null
  websiteUrl: string | null
  defaultMinutes: number | null
} | null {
  const name = fields.name.trim()
  const minutes = parseMinutes(fields.minutes)
  const website = normalizeWebsite(fields.website)
  if (!name) {
    setError('Der Name fehlt.')
    return null
  }
  if (minutes === undefined) {
    setError('Die Dauer liegt zwischen 5 und 1440 Minuten.')
    return null
  }
  const urlProblem = websiteError(website)
  if (urlProblem) {
    setError(urlProblem)
    return null
  }
  if (fields.address.trim().length > 300) {
    setError('Die Adresse ist zu lang.')
    return null
  }
  return {
    name,
    kind: fields.kind,
    address: fields.address.trim() || null,
    websiteUrl: website || null,
    defaultMinutes: minutes,
  }
}

async function save(shop: ShopDto): Promise<void> {
  const draft = drafts.get(shop.id)
  if (!draft) return
  if (!isDirty(draft)) {
    draft.error = ''
    return
  }
  const body = bodyOf(draft, (message) => (draft.error = message))
  if (!body) return
  /*
   * Ein Online-Ort ist nie Abholort (E11). Dient der Ort offenen Sendungen
   * als Abhol- oder Abgabeort, erst fragen.
   */
  if (body.kind === 'ONLINE' && shop.kind === 'STORE' && shop.pickupShipmentCount > 0) {
    const count =
      shop.pickupShipmentCount === 1 ? '1 Sendung' : `${shop.pickupShipmentCount} Sendungen`
    if (!window.confirm(`${shop.name} ist Abholort von ${count}. Trotzdem online?`)) {
      draft.kind = 'STORE'
      if (!isDirty(draft)) return
      body.kind = 'STORE'
    }
  }
  try {
    const saved = await updateShop.mutateAsync({ id: shop.id, body })
    // Gespeichert: der Entwurf ist wieder sauber und folgt dem Server.
    drafts.set(shop.id, draftOf(saved))
  } catch (cause) {
    draft.error = cause instanceof Error ? cause.message : 'Speichern fehlgeschlagen.'
  }
}

async function remove(shop: ShopDto): Promise<void> {
  if (
    !window.confirm(
      `«${shop.name}» löschen? Artikel rücken auf ihren nächsten Ort; der Ort bleibt 30 Tage im Papierkorb.`,
    )
  ) {
    return
  }
  try {
    await deleteShop.mutateAsync(shop.id)
    drafts.delete(shop.id)
    showNotice('Orte', `«${shop.name}» liegt im Papierkorb.`)
  } catch (cause) {
    showNotice('Orte', cause instanceof Error ? cause.message : 'Löschen fehlgeschlagen.')
  }
}

function emptyFields(): Fields {
  return { name: '', kind: 'STORE', address: '', website: '', minutes: '' }
}
const fresh = reactive<Fields>(emptyFields())
const newError = ref('')

async function add(): Promise<void> {
  newError.value = ''
  const body = bodyOf(fresh, (message) => (newError.value = message))
  if (!body) return
  try {
    await createShop.mutateAsync(body)
    Object.assign(fresh, emptyFields())
  } catch (cause) {
    newError.value = cause instanceof Error ? cause.message : 'Anlegen fehlgeschlagen.'
  }
}

/** Neuer Ort: ein Treffer füllt Name und Adresse. */
function pickNew(hit: PlaceSearchHitDto): void {
  const fields = fieldsFromHit(hit)
  fresh.name = fields.name
  fresh.address = fields.address
  fresh.kind = 'STORE'
  newError.value = ''
}

const newHits = ref<InstanceType<typeof PlaceSearchHits> | null>(null)

/*
 * Bestehender Ort: «Adresse suchen» öffnet ein eigenes Suchfeld. Das
 * Adressfeld speichert beim Verlassen und bei Enter; suchte es selbst, würde
 * der Suchtext («Coop Uster») als Adresse gespeichert.
 */
const addressSearchFor = ref<string | null>(null)
const addressQuery = ref('')
/** In `v-for` ist die Vorlagen-Referenz eine Liste; offen ist höchstens eine Suche. */
const addressHits = ref<Array<InstanceType<typeof PlaceSearchHits>>>([])

function openAddressSearch(shop: ShopDto): void {
  addressSearchFor.value = shop.id
  addressQuery.value = shop.name
  void nextTick(() => {
    const input = document.getElementById(`shop-address-search-${shop.id}`)
    if (input instanceof HTMLInputElement) {
      input.focus()
      input.select()
    }
  })
}

function closeAddressSearch(shop: ShopDto): void {
  addressSearchFor.value = null
  addressQuery.value = ''
  void nextTick(() => document.getElementById(`shop-address-${shop.id}`)?.focus())
}

function onAddressSearchKeydown(shop: ShopDto, event: KeyboardEvent): void {
  if (addressHits.value[0]?.onKeydown(event)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    closeAddressSearch(shop)
  } else if (event.key === 'Enter') {
    // Enter ohne vorgewählten Treffer speichert nichts: Es ist ein Suchfeld.
    event.preventDefault()
  }
}

/** Ein Treffer setzt die Adresse und speichert gleich. */
function pickAddress(shop: ShopDto, hit: PlaceSearchHitDto): void {
  const draft = drafts.get(shop.id)
  if (!draft) return
  draft.address = fieldsFromHit(hit).address
  addressSearchFor.value = null
  addressQuery.value = ''
  void save(shop)
}

function counts(shop: ShopDto): string {
  const parts: string[] = []
  if (shop.openItemCount > 0) parts.push(`${shop.openItemCount} Artikel offen`)
  if (shop.pickupCount > 0) {
    parts.push(shop.pickupCount === 1 ? '1 Paket' : `${shop.pickupCount} Pakete`)
  }
  if (shop.openTaskCount > 0) {
    parts.push(shop.openTaskCount === 1 ? '1 Aufgabe' : `${shop.openTaskCount} Aufgaben`)
  }
  return parts.join(' · ') || 'Nichts offen'
}

const SELECT =
  'h-10 rounded-md border border-input bg-background px-2 text-sm max-md:h-11 max-md:text-base'
</script>

<template>
  <div class="space-y-3" data-testid="places-editor">
    <p
      v-if="showOnlineHint"
      class="flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
      data-testid="places-online-hint"
    >
      <Globe class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span class="flex-1">
        Online-Shops bitte selbst als «Online» markieren: Deren Artikel stehen dann unter «Online
        bestellen», und sie erscheinen nicht bei «Ich bin bei …».
      </span>
      <button type="button" class="shrink-0 underline underline-offset-2" @click="dismissHint">
        Verstanden
      </button>
    </p>

    <p v-if="shops.isSuccess.value && sorted.length === 0" class="text-sm text-muted-foreground">
      Noch keine Orte. Lege unten einen an — oder wähle beim Erfassen einen neuen unter «Ort».
    </p>

    <ul class="space-y-3">
      <li
        v-for="{ shop, draft } in rows"
        :key="shop.id"
        class="space-y-2 rounded-lg border p-3"
        data-testid="shop-row"
      >
        <div class="flex flex-wrap items-end gap-2">
          <div class="min-w-0 flex-[2_1_10rem] space-y-1">
            <label :for="`shop-name-${shop.id}`" class="block text-xs text-muted-foreground"
              >Name</label
            >
            <Input
              :id="`shop-name-${shop.id}`"
              v-model="draft.name"
              :invalid="Boolean(draft.error)"
              @blur="save(shop)"
              @keydown.enter.prevent="save(shop)"
            />
          </div>
          <div class="space-y-1">
            <label :for="`shop-kind-${shop.id}`" class="block text-xs text-muted-foreground"
              >Art</label
            >
            <select
              :id="`shop-kind-${shop.id}`"
              v-model="draft.kind"
              :class="SELECT"
              @change="save(shop)"
            >
              <option value="STORE">{{ PLACE_KIND_LABELS.STORE }}</option>
              <option value="ONLINE">{{ PLACE_KIND_LABELS.ONLINE }}</option>
            </select>
          </div>
          <div class="w-24 space-y-1">
            <label :for="`shop-min-${shop.id}`" class="block text-xs text-muted-foreground">
              Dauer (min)
            </label>
            <Input
              :id="`shop-min-${shop.id}`"
              v-model="draft.minutes"
              type="number"
              placeholder="60"
              @blur="save(shop)"
              @keydown.enter.prevent="save(shop)"
            />
          </div>
          <Button
            variant="ghost"
            size="icon"
            :aria-label="`${shop.name} löschen`"
            @click="remove(shop)"
          >
            <Trash2 class="size-4" aria-hidden="true" />
          </Button>
        </div>

        <div class="grid gap-2 sm:grid-cols-2">
          <div v-if="draft.kind === 'STORE'" class="min-w-0 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <label :for="`shop-address-${shop.id}`" class="block text-xs text-muted-foreground">
                Adresse
              </label>
              <button
                v-if="addressSearchFor !== shop.id"
                type="button"
                class="inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-xs text-primary underline-offset-2 hover:underline max-md:min-h-11"
                @click="openAddressSearch(shop)"
              >
                <Search class="size-3" aria-hidden="true" />
                Adresse suchen
              </button>
            </div>
            <Input
              :id="`shop-address-${shop.id}`"
              v-model="draft.address"
              placeholder="freiwillig"
              autocomplete="off"
              @blur="save(shop)"
              @keydown.enter.prevent="save(shop)"
            />
            <div
              v-if="addressSearchFor === shop.id"
              class="space-y-1 rounded-md border border-dashed p-2"
            >
              <div class="flex items-center gap-2">
                <Input
                  :id="`shop-address-search-${shop.id}`"
                  v-model="addressQuery"
                  class="min-w-0 flex-1"
                  placeholder="Suchen, z.B. «Coop Uster»"
                  :aria-label="`Adresse für ${shop.name} suchen`"
                  autocomplete="off"
                  :aria-controls="addressHits[0]?.open ? addressHits[0].listboxId : undefined"
                  :aria-activedescendant="addressHits[0]?.activeId"
                  @keydown="onAddressSearchKeydown(shop, $event)"
                />
                <Button type="button" size="sm" variant="ghost" @click="closeAddressSearch(shop)">
                  Abbrechen
                </Button>
              </div>
              <PlaceSearchHits
                ref="addressHits"
                :text="addressQuery"
                field="address"
                @pick="pickAddress(shop, $event)"
              />
            </div>
          </div>
          <div class="min-w-0 space-y-1">
            <label :for="`shop-web-${shop.id}`" class="block text-xs text-muted-foreground">
              Website
            </label>
            <Input
              :id="`shop-web-${shop.id}`"
              v-model="draft.website"
              type="url"
              inputmode="url"
              :placeholder="draft.kind === 'ONLINE' ? 'https://…' : 'freiwillig'"
              autocomplete="off"
              @blur="save(shop)"
              @keydown.enter.prevent="save(shop)"
            />
          </div>
        </div>

        <p v-if="draft.error" class="text-sm text-destructive">{{ draft.error }}</p>
        <div v-else class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span class="text-muted-foreground">{{ counts(shop) }}</span>
          <a
            v-if="shop.kind === 'STORE' && mapsUrl(shop.address)"
            :href="mapsUrl(shop.address)!"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
          >
            <MapPin class="size-3" aria-hidden="true" />
            In Karten öffnen
          </a>
          <a
            v-if="shop.websiteUrl"
            :href="shop.websiteUrl"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
          >
            <ExternalLink class="size-3" aria-hidden="true" />
            Website
          </a>
        </div>
      </li>
    </ul>

    <form class="space-y-2 border-t pt-4" @submit.prevent="add">
      <h3 class="text-sm font-semibold">Neuer Ort</h3>
      <div class="flex flex-wrap items-end gap-2">
        <div class="min-w-0 flex-[2_1_10rem] space-y-1">
          <label for="shop-new-name" class="block text-xs text-muted-foreground">Name</label>
          <Input
            id="shop-new-name"
            v-model="fresh.name"
            :invalid="Boolean(newError)"
            :placeholder="fresh.kind === 'STORE' ? 'z.B. Coop Uster – sucht mit' : undefined"
            autocomplete="off"
            :aria-controls="newHits?.open ? newHits.listboxId : undefined"
            :aria-activedescendant="newHits?.activeId"
            @keydown="newHits?.onKeydown($event)"
          />
        </div>
        <div class="space-y-1">
          <label for="shop-new-kind" class="block text-xs text-muted-foreground">Art</label>
          <select id="shop-new-kind" v-model="fresh.kind" :class="SELECT">
            <option value="STORE">{{ PLACE_KIND_LABELS.STORE }}</option>
            <option value="ONLINE">{{ PLACE_KIND_LABELS.ONLINE }}</option>
          </select>
        </div>
        <div class="w-24 space-y-1">
          <label for="shop-new-min" class="block text-xs text-muted-foreground">Dauer (min)</label>
          <Input id="shop-new-min" v-model="fresh.minutes" type="number" placeholder="60" />
        </div>
      </div>
      <PlaceSearchHits
        ref="newHits"
        :text="fresh.name"
        :active="fresh.kind === 'STORE'"
        @pick="pickNew"
      />
      <div class="grid gap-2 sm:grid-cols-2">
        <div v-if="fresh.kind === 'STORE'" class="min-w-0 space-y-1">
          <label for="shop-new-address" class="block text-xs text-muted-foreground">Adresse</label>
          <Input
            id="shop-new-address"
            v-model="fresh.address"
            placeholder="freiwillig"
            autocomplete="off"
          />
        </div>
        <div class="min-w-0 space-y-1">
          <label for="shop-new-web" class="block text-xs text-muted-foreground">Website</label>
          <Input
            id="shop-new-web"
            v-model="fresh.website"
            type="url"
            inputmode="url"
            :placeholder="fresh.kind === 'ONLINE' ? 'https://…' : 'freiwillig'"
            autocomplete="off"
          />
        </div>
      </div>
      <div class="flex justify-end">
        <Button type="submit" :loading="createShop.isPending.value">
          <Plus class="size-4" aria-hidden="true" />
          Anlegen
        </Button>
      </div>
      <p v-if="newError" class="text-sm text-destructive" role="alert">{{ newError }}</p>
    </form>
  </div>
</template>
