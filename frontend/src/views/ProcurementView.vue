<script setup lang="ts">
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import ShoppingList from '@/components/procurement/ShoppingList.vue'

/**
 * Besorgen: die Einkaufsliste.
 *
 * Die Sendungen hatten hier bis 22.12.2026 einen zweiten Reiter; sie sind
 * jetzt ein eigener Bereich (`/sendungen`, `ShipmentsView`), denn eine
 * Sendung muss nicht zu einer Besorgung gehören und umgekehrt. Die alte
 * Adresse `/besorgen/sendungen` leitet dorthin weiter.
 *
 * «+ Neu» öffnet «Neu erfassen» mit dem Diktat; eine Besorgung von Hand
 * erfasst man dort unter «Manuell» (`docs/spec-erfassen.md`, 20).
 */
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
    <div class="flex items-center gap-3 sm:items-end sm:justify-between">
      <h1 class="flex-1 text-2xl font-semibold tracking-tight">Besorgen</h1>
      <NewEntryButton />
    </div>

    <ShoppingList />
  </div>
</template>
