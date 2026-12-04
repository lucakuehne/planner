<script setup lang="ts">
import { RouterView } from 'vue-router'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import { useSessionStore } from '@/stores/session'

const session = useSessionStore()

async function retry(): Promise<void> {
  await session.initialize()
  if (!session.unreachable) window.location.reload()
}
</script>

<template>
  <div class="min-h-dvh bg-background text-foreground">
    <div
      v-if="session.initializing"
      class="flex min-h-dvh items-center justify-center text-muted-foreground"
    >
      <span class="text-sm">Wird geladen …</span>
    </div>

    <!--
      Nicht erreichbar ist etwas anderes als nicht angemeldet. Wer hier zur
      Anmeldeseite umleitet, behauptet etwas, das er nicht weiss.
    -->
    <div v-else-if="session.unreachable" class="flex min-h-dvh items-center justify-center px-4">
      <Alert variant="destructive" class="max-w-md">
        <p class="font-medium">Der Server ist nicht erreichbar.</p>
        <p class="mt-1">
          Die Anwendung konnte keine Verbindung herstellen. Deine Sitzung ist davon nicht betroffen.
        </p>
        <Button variant="outline" size="sm" class="mt-3" @click="retry">Erneut versuchen</Button>
      </Alert>
    </div>

    <RouterView v-else />
  </div>
</template>
