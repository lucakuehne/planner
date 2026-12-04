<script setup lang="ts">
import { ChevronRight, Globe, Store } from 'lucide-vue-next'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useShops } from '@/api/queries'
import ProcurementDialogFrame from './ProcurementDialogFrame.vue'

/**
 * «Ich bin bei …»: welcher Laden gerade dran ist.
 *
 * Zur Wahl stehen **alle** Läden, in denen etwas zu tun ist — offene Artikel
 * an beliebiger Stelle der Ladenliste oder Pakete zum Abholen bzw. Abgeben.
 * So erreicht man auch einen Laden, der nirgends Hauptladen ist (Migros als
 * zweiter Laden für die Milch), den die Gruppen der Liste nicht zeigen.
 */
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
const shops = useShops()

const candidates = computed(() =>
  (shops.data.value ?? [])
    .filter((shop) => shop.openItemCount + shop.pickupCount > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'de-CH')),
)

function parts(openItems: number, pickups: number): string {
  const out: string[] = []
  if (openItems > 0) out.push(`${openItems} Artikel`)
  if (pickups > 0) out.push(pickups === 1 ? '1 Paket' : `${pickups} Pakete`)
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
      In keinem Laden ist gerade etwas zu tun.
    </p>
    <ul v-else class="-mx-2">
      <li v-for="shop in candidates" :key="shop.id">
        <button
          type="button"
          class="flex min-h-14 w-full items-center gap-3 rounded-md px-2 text-left hover:bg-accent"
          @click="go(shop.id)"
        >
          <component
            :is="shop.kind === 'ONLINE' ? Globe : Store"
            class="size-5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-medium">{{ shop.name }}</span>
            <span class="block text-xs text-muted-foreground">
              {{ parts(shop.openItemCount, shop.pickupCount) }}
            </span>
          </span>
          <ChevronRight class="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </ProcurementDialogFrame>
</template>
