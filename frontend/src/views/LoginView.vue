<script setup lang="ts">
import { loginRequestSchema } from '@planner/shared'
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '@/api/client'
import AuthShell from '@/components/AuthShell.vue'
import FormField from '@/components/FormField.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useSessionStore } from '@/stores/session'

const session = useSessionStore()
const router = useRouter()
const route = useRoute()

const form = reactive({ email: '', password: '' })
const fieldErrors = ref<Record<string, string>>({})
const formError = ref('')
const submitting = ref(false)

/**
 * Nur relative Ziele zulassen.
 *
 * Ein `?weiter=` aus der Adressleiste ist Benutzereingabe. Ohne diese Prüfung
 * liesse sich damit nach der Anmeldung auf eine fremde Seite umleiten.
 */
function safeRedirect(): string | null {
  const raw = route.query.weiter
  if (typeof raw !== 'string') return null
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : null
}

async function submit(): Promise<void> {
  fieldErrors.value = {}
  formError.value = ''

  const parsed = loginRequestSchema.safeParse({ email: form.email, password: form.password })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      fieldErrors.value[issue.path.map(String).join('.')] ??= issue.message
    }
    return
  }

  submitting.value = true
  try {
    await session.login(parsed.data.email, parsed.data.password)
    const target = safeRedirect()
    await (target ? router.push(target) : router.push({ name: 'aktuell' }))
  } catch (error) {
    // Das Backend unterscheidet bewusst nicht zwischen unbekannter Adresse
    // und falschem Passwort — die Meldung wird hier unverändert übernommen.
    formError.value =
      error instanceof ApiError ? error.message : 'Die Verbindung zum Server ist fehlgeschlagen.'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AuthShell title="Anmelden" subtitle="Willkommen zurück.">
    <form class="space-y-5" novalidate @submit.prevent="submit">
      <Alert v-if="formError" variant="destructive">{{ formError }}</Alert>

      <FormField id="email" label="E-Mail-Adresse" :error="fieldErrors.email">
        <Input
          id="email"
          v-model="form.email"
          type="email"
          autocomplete="username"
          :invalid="!!fieldErrors.email"
        />
      </FormField>

      <FormField id="password" label="Passwort" :error="fieldErrors.password">
        <Input
          id="password"
          v-model="form.password"
          type="password"
          autocomplete="current-password"
          :invalid="!!fieldErrors.password"
        />
      </FormField>

      <Button type="submit" class="w-full" :loading="submitting">Anmelden</Button>
    </form>
  </AuthShell>
</template>
