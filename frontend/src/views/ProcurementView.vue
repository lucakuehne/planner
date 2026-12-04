<script setup lang="ts">
import { RouterLink } from 'vue-router'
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
 */
defineProps<{ reiter: 'liste' | 'sendungen' }>()
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <h1 class="text-2xl font-semibold tracking-tight">Besorgen</h1>
      <nav class="flex gap-1 rounded-lg bg-muted p-1" aria-label="Besorgen">
        <RouterLink
          :to="{ name: 'besorgen' }"
          class="flex h-11 items-center rounded-md px-4 text-sm sm:h-9"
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
          class="flex h-11 items-center rounded-md px-4 text-sm sm:h-9"
          :class="
            reiter === 'sendungen' ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'
          "
          :aria-current="reiter === 'sendungen' ? 'page' : undefined"
          data-testid="tab-sendungen"
        >
          Sendungen
        </RouterLink>
      </nav>
    </div>

    <ShoppingList v-show="reiter === 'liste'" />
    <ShipmentList v-if="reiter === 'sendungen'" />
  </div>
</template>
