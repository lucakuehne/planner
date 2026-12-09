<script setup lang="ts">
import { RouterLink } from 'vue-router'
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import ShipmentList from '@/components/procurement/ShipmentList.vue'
import ShoppingList from '@/components/procurement/ShoppingList.vue'

/**
 * Besorgen: die Einkaufsliste und die Sendungen.
 *
 * Eine Ansicht mit zwei Reitern unter **einer** Route (`besorgen`): die Shell
 * hängt sie beim Wechsel nicht neu ein, und was im Erfassungsfeld steht,
 * bleibt stehen. Die Liste bleibt dafür eingehängt (`v-show`), samt
 * aufgeklapptem «Besorgt» und Auswahl; die Sendungen laden erst, wenn man
 * hinschaut — ihr Zustand steht ohnehin in der Adresse (`?status=`).
 *
 * «+ Neu» wählt je nach Reiter Besorgung oder Sendung vor. Auf dem Telefon
 * steht es oben rechts neben dem Titel wie in den anderen Ansichten, die
 * Reiter darunter über die ganze Breite; sonst passte die Zeile nicht.
 */
defineProps<{ reiter: 'liste' | 'sendungen' }>()
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
    <div class="flex flex-wrap items-center gap-3 sm:items-end sm:justify-between">
      <h1 class="text-2xl font-semibold tracking-tight max-sm:flex-1">Besorgen</h1>
      <!-- Unter sm `contents`: Reiter und Knopf ordnen sich in die äussere Zeile ein. -->
      <div class="contents sm:flex sm:items-center sm:gap-2">
        <nav
          class="flex gap-1 rounded-lg bg-muted p-1 max-sm:order-last max-sm:w-full"
          aria-label="Besorgen"
        >
          <RouterLink
            :to="{ name: 'besorgen' }"
            class="flex h-11 items-center justify-center rounded-md px-4 text-sm max-sm:flex-1 sm:h-9"
            :class="
              reiter === 'liste' ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'
            "
            :aria-current="reiter === 'liste' ? 'page' : undefined"
            data-testid="tab-liste"
          >
            Liste
          </RouterLink>
          <RouterLink
            :to="{ name: 'besorgen', params: { reiter: 'sendungen' } }"
            class="flex h-11 items-center justify-center rounded-md px-4 text-sm max-sm:flex-1 sm:h-9"
            :class="
              reiter === 'sendungen'
                ? 'bg-background font-medium shadow-sm'
                : 'text-muted-foreground'
            "
            :aria-current="reiter === 'sendungen' ? 'page' : undefined"
            data-testid="tab-sendungen"
          >
            Sendungen
          </RouterLink>
        </nav>
        <NewEntryButton :kind="reiter === 'sendungen' ? 'shipment' : 'item'" />
      </div>
    </div>

    <ShoppingList v-show="reiter === 'liste'" />
    <ShipmentList v-if="reiter === 'sendungen'" />
  </div>
</template>
