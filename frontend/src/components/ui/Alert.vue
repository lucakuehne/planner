<script setup lang="ts">
import { cn } from '@/lib/utils'

defineProps<{ variant?: 'default' | 'destructive' | 'warning'; class?: string }>()
</script>

<template>
  <div
    role="alert"
    :class="
      cn(
        'rounded-md border px-4 py-3 text-sm',
        variant === 'destructive' && 'border-destructive/50 bg-destructive/10 text-destructive',
        variant === 'warning' && 'border-warning/50 bg-warning/10 text-warning-foreground',
        (!variant || variant === 'default') && 'border-border bg-muted text-foreground',
        $props.class,
      )
    "
  >
    <slot />
  </div>
</template>
