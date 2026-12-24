<script setup lang="ts">
import type { DictationSampleListItem } from '@planner/shared'
import { ref } from 'vue'
import { formatDate, formatTime } from '@/composables/useFormat'
import { sampleSummary } from '@/lib/dictation-samples'
import DictationSampleDetail from './DictationSampleDetail.vue'

/** Eine Zeile der aufbewahrten Diktate; ein Tipp zeigt Text und Karten darunter. */
defineProps<{ item: DictationSampleListItem }>()
const open = ref(false)
</script>

<template>
  <li>
    <button
      type="button"
      class="block min-h-11 w-full px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="block break-words">{{ item.excerpt }}</span>
      <span class="block text-xs text-muted-foreground">
        {{ formatDate(item.dictatedAt) }}, {{ formatTime(item.dictatedAt) }} ·
        {{ sampleSummary(item)
        }}<template v-if="item.source === 'manual'"> · schlecht erkannt</template
        ><template v-if="item.answer"> · Antwort zu einem Eintrag</template
        ><template v-if="item.keep"> · behalten</template
        ><template v-if="item.evalCase"> · Messfall</template>
      </span>
    </button>
    <DictationSampleDetail v-if="open" :id="item.id" />
  </li>
</template>
