<script setup lang="ts">
import type { ShopDto, ShopKind } from '@planner/shared'
import { Plus, Trash2 } from 'lucide-vue-next'
import { computed, reactive, ref, watch } from 'vue'
import { useCreateShop, useDeleteShop, useShops, useUpdateShop } from '@/api/queries'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { showNotice } from '@/composables/useNotices'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'

/**
 * Die Läden verwalten: Name, Art, übliche Dauer eines Einkaufs.
 *
 * Gespeichert wird je Zeile, sobald man sie verlässt — eine Liste mit einem
 * einzigen «Speichern» am Ende verlöre bei einem Namenskonflikt alle anderen
 * Änderungen mit.
 */
const emit = defineEmits<{ close: [] }>()

const shops = useShops()
const createShop = useCreateShop()
const updateShop = useUpdateShop()
const deleteShop = useDeleteShop()

interface Draft {
  name: string
  kind: ShopKind
  minutes: string
  error: string
  /** Die Serverwerte, aus denen der Entwurf entstand — zum Erkennen von Eingaben. */
  base: { name: string; kind: ShopKind; minutes: string }
}

const drafts = reactive(new Map<string, Draft>())
const sorted = computed(() =>
  [...(shops.data.value ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'de-CH')),
)

function draftOf(shop: ShopDto): Draft {
  const base = {
    name: shop.name,
    kind: shop.kind,
    minutes: shop.defaultMinutes === null ? '' : String(shop.defaultMinutes),
  }
  return { ...base, error: '', base }
}

function isDirty(draft: Draft): boolean {
  return (
    draft.name !== draft.base.name ||
    draft.kind !== draft.base.kind ||
    draft.minutes !== draft.base.minutes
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

function parseMinutes(text: string): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  if (!Number.isInteger(value) || value < 5 || value > 1440) return undefined
  return value
}

async function save(shop: ShopDto): Promise<void> {
  const draft = drafts.get(shop.id)
  if (!draft) return
  const name = draft.name.trim()
  const minutes = parseMinutes(draft.minutes)
  if (!name) {
    draft.error = 'Der Name fehlt.'
    return
  }
  if (minutes === undefined) {
    draft.error = 'Die Dauer liegt zwischen 5 und 1440 Minuten.'
    return
  }
  if (name === shop.name && draft.kind === shop.kind && minutes === shop.defaultMinutes) {
    drafts.set(shop.id, draftOf(shop))
    return
  }
  try {
    const saved = await updateShop.mutateAsync({
      id: shop.id,
      body: { name, kind: draft.kind, defaultMinutes: minutes },
    })
    // Gespeichert: der Entwurf ist wieder sauber und folgt dem Server.
    drafts.set(shop.id, draftOf(saved))
  } catch (cause) {
    draft.error = cause instanceof Error ? cause.message : 'Speichern fehlgeschlagen.'
  }
}

async function remove(shop: ShopDto): Promise<void> {
  if (!window.confirm(`«${shop.name}» löschen? Artikel rücken auf ihren nächsten Laden.`)) return
  try {
    await deleteShop.mutateAsync(shop.id)
    drafts.delete(shop.id)
    showNotice('Besorgen', `«${shop.name}» liegt im Papierkorb.`)
  } catch (cause) {
    showNotice('Besorgen', cause instanceof Error ? cause.message : 'Löschen fehlgeschlagen.')
  }
}

const newName = ref('')
const newKind = ref<ShopKind>('STORE')
const newMinutes = ref('')
const newError = ref('')

async function add(): Promise<void> {
  const name = newName.value.trim()
  const minutes = parseMinutes(newMinutes.value)
  if (!name) {
    newError.value = 'Der Name fehlt.'
    return
  }
  if (minutes === undefined) {
    newError.value = 'Die Dauer liegt zwischen 5 und 1440 Minuten.'
    return
  }
  try {
    await createShop.mutateAsync({ name, kind: newKind.value, defaultMinutes: minutes })
    newName.value = ''
    newMinutes.value = ''
    newKind.value = 'STORE'
    newError.value = ''
  } catch (cause) {
    newError.value = cause instanceof Error ? cause.message : 'Anlegen fehlgeschlagen.'
  }
}

const SELECT =
  'h-10 rounded-md border border-input bg-background px-2 text-sm max-md:h-11 max-md:text-base'
</script>

<template>
  <ProcurementDialogFrame title="Läden" testid="shops-dialog" @close="emit('close')">
    <p
      v-if="shops.isSuccess.value && sorted.length === 0"
      class="mb-4 text-sm text-muted-foreground"
    >
      Noch keine Läden. Lege unten einen an — oder wähle beim Erfassen einer Besorgung einen neuen
      unter «Laden».
    </p>

    <ul class="space-y-3">
      <li
        v-for="{ shop, draft } in rows"
        :key="shop.id"
        class="space-y-1 rounded-lg border p-3"
        data-testid="shop-row"
      >
        <div class="flex flex-wrap items-end gap-2">
          <div class="min-w-0 flex-[2_1_10rem] space-y-1">
            <label :for="`shop-name-${shop.id}`" class="text-xs text-muted-foreground">Name</label>
            <Input
              :id="`shop-name-${shop.id}`"
              v-model="draft.name"
              :invalid="Boolean(draft.error)"
              @blur="save(shop)"
              @keydown.enter.prevent="save(shop)"
            />
          </div>
          <div class="space-y-1">
            <label :for="`shop-kind-${shop.id}`" class="text-xs text-muted-foreground">Art</label>
            <select
              :id="`shop-kind-${shop.id}`"
              v-model="draft.kind"
              :class="SELECT"
              @change="save(shop)"
            >
              <option value="STORE">Laden</option>
              <option value="ONLINE">Online</option>
            </select>
          </div>
          <div class="w-24 space-y-1">
            <label :for="`shop-min-${shop.id}`" class="text-xs text-muted-foreground">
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
        <p v-if="draft.error" class="text-sm text-destructive">
          {{ draft.error }}
        </p>
        <p v-else class="text-xs text-muted-foreground">
          {{ shop.openItemCount }} Artikel offen<template v-if="shop.pickupCount > 0">
            · {{ shop.pickupCount === 1 ? '1 Paket' : `${shop.pickupCount} Pakete` }}</template
          >
        </p>
      </li>
    </ul>

    <form class="mt-5 space-y-2 border-t pt-4" @submit.prevent="add">
      <h3 class="text-sm font-semibold">Neuer Laden</h3>
      <div class="flex flex-wrap items-end gap-2">
        <div class="min-w-0 flex-[2_1_10rem] space-y-1">
          <label for="shop-new-name" class="text-xs text-muted-foreground">Name</label>
          <Input id="shop-new-name" v-model="newName" :invalid="Boolean(newError)" />
        </div>
        <div class="space-y-1">
          <label for="shop-new-kind" class="text-xs text-muted-foreground">Art</label>
          <select id="shop-new-kind" v-model="newKind" :class="SELECT">
            <option value="STORE">Laden</option>
            <option value="ONLINE">Online</option>
          </select>
        </div>
        <div class="w-24 space-y-1">
          <label for="shop-new-min" class="text-xs text-muted-foreground">Dauer (min)</label>
          <Input id="shop-new-min" v-model="newMinutes" type="number" placeholder="60" />
        </div>
        <Button type="submit" :loading="createShop.isPending.value">
          <Plus class="size-4" aria-hidden="true" />
          Anlegen
        </Button>
      </div>
      <p v-if="newError" class="text-sm text-destructive" role="alert">{{ newError }}</p>
    </form>
  </ProcurementDialogFrame>
</template>
