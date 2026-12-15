<script setup lang="ts">
import { ChevronRight, Store } from 'lucide-vue-next'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useShops } from '@/api/queries'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'

/**
 * «Ich bin bei …»: an welchem Ort man gerade ist.
 *
 * Zur Wahl stehen **alle Vor-Ort-Orte**, an denen etwas zu tun ist — offene
 * Artikel an beliebiger Stelle der Ortsliste, Pakete zum Abholen bzw.
 * Abgeben oder Aufgaben, die man dort erledigen kann («Waschstrasse Hinwil ·
 * 1 Aufgabe»). Online-Orte nicht: dort steht man nie
 * (`docs/entwurf-orte-reihenfolge-nachfragen.md`, 7.6). So erreicht man auch
 * einen Ort, der nirgends Hauptort ist (Migros als zweiter Ort für die
 * Milch), den die Gruppen der Liste nicht zeigen.
 */
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
const shops = useShops()

const candidates = computed(() =>
  (shops.data.value ?? [])
    .filter(
      (shop) =>
        shop.kind === 'STORE' && shop.openItemCount + shop.pickupCount + shop.openTaskCount > 0,
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'de-CH')),
)

function parts(openItems: number, pickups: number, tasks: number): string {
  const out: string[] = []
  if (openItems > 0) out.push(`${openItems} Artikel`)
  if (pickups > 0) out.push(pickups === 1 ? '1 Paket' : `${pickups} Pakete`)
  if (tasks > 0) out.push(tasks === 1 ? '1 Aufgabe' : `${tasks} Aufgaben`)
  return out.join(' · ')
}

function go(shopId: string): void {
  emit('close')
  void router.push({ name: 'besorgen-laden', params: { shopId } })
}
</script>

<template>
  <ProcurementDialogFrame title="Ich bin bei …" narrow testid="shop-picker" @close="emit('close')">
    <p
      v-if="shops.isSuccess.value && candidates.length === 0"
      class="text-sm text-muted-foreground"
    >
      An keinem Ort ist gerade etwas zu tun.
    </p>
    <ul v-else class="-mx-2">
      <li v-for="shop in candidates" :key="shop.id">
        <button
          type="button"
          class="flex min-h-14 w-full items-center gap-3 rounded-md px-2 text-left hover:bg-accent"
          @click="go(shop.id)"
        >
          <Store class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium">{{ shop.name }}</span>
            <span class="block text-xs text-muted-foreground">
              {{ parts(shop.openItemCount, shop.pickupCount, shop.openTaskCount) }}
            </span>
          </span>
          <ChevronRight class="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </ProcurementDialogFrame>
</template>
