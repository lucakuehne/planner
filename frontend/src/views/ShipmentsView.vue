<script setup lang="ts">
import NewEntryButton from '@/components/layout/NewEntryButton.vue'
import ShipmentList from '@/components/procurement/ShipmentList.vue'

/**
 * Sendungen: ein eigener Bereich (seit 22.12.2026; vorher ein Reiter von
 * Besorgen unter `/besorgen/sendungen`, das jetzt hierher weiterleitet).
 *
 * Eine Sendung muss nicht zu einer Besorgung gehören: ein Paket von Mami,
 * ein Geschenk, eine Rücksendung. Verknüpfte Artikel bleiben möglich, aber
 * freiwillig. Am Computer steht der Bereich in der Seitenleiste neben
 * «Besorgen», auf dem Handy unter «Mehr».
 *
 * Der Reiter (Abholbereit, Erwartet, Verschicken, Erledigt) steht in der
 * Adresse (`?status=`, `ShipmentList`). «+ Neu» öffnet «Neu erfassen» mit
 * dem Diktat; eine Sendung von Hand erfasst man dort unter «Manuell».
 */
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
    <div class="flex items-center gap-3 sm:items-end sm:justify-between">
      <h1 class="flex-1 text-2xl font-semibold tracking-tight">Sendungen</h1>
      <NewEntryButton />
    </div>

    <ShipmentList />
  </div>
</template>
