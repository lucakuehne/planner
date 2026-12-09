<script setup lang="ts">
import { setupRequestSchema } from '@planner/shared'
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError } from '@/api/client'
import AuthShell from '@/components/AuthShell.vue'
import FormField from '@/components/FormField.vue'
import Alert from '@/components/ui/Alert.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useSessionStore } from '@/stores/session'

/**
 * Ersteinrichtung.
 *
 * Nur erreichbar, solange kein Benutzer existiert — danach ist die
 * Registrierung geschlossen und weitere Konten entstehen ausschliesslich
 * über eine Einladung.
 */
const session = useSessionStore()
const router = useRouter()

const form = reactive({ displayName: '', email: '', password: '', passwordRepeat: '' })
const fieldErrors = ref<Record<string, string>>({})
const formError = ref('')
const submitting = ref(false)

async function submit(): Promise<void> {
  fieldErrors.value = {}
  formError.value = ''

  // Dasselbe Schema, das auch das Backend prüft: identische Regeln, identische
  // Meldungen — nur eben ohne Netzwerkweg.
  const parsed = setupRequestSchema.safeParse({
    email: form.email,
    password: form.password,
    displayName: form.displayName,
  })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.map(String).join('.')
      fieldErrors.value[path] ??= issue.message
    }
    return
  }
  if (form.password !== form.passwordRepeat) {
    fieldErrors.value.passwordRepeat = 'Die beiden Passwörter stimmen nicht überein.'
    return
  }

  submitting.value = true
  try {
    await session.setup(parsed.data)
    await router.push({ name: 'aktuell' })
  } catch (error) {
    if (error instanceof ApiError) {
      fieldErrors.value = error.fieldErrors
      formError.value = Object.keys(error.fieldErrors).length ? '' : error.message
    } else {
      formError.value = 'Die Verbindung zum Server ist fehlgeschlagen.'
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <AuthShell
    title="Planner einrichten"
    subtitle="Dies ist die einmalige Ersteinrichtung. Danach entstehen weitere Konten nur noch über eine Einladung."
  >
    <form class="space-y-5" novalidate @submit.prevent="submit">
      <Alert v-if="formError" variant="destructive">{{ formError }}</Alert>

      <FormField id="displayName" label="Name" :error="fieldErrors.displayName">
        <Input
          id="displayName"
          v-model="form.displayName"
          autocomplete="name"
          :invalid="!!fieldErrors.displayName"
        />
      </FormField>

      <FormField id="email" label="E-Mail-Adresse" :error="fieldErrors.email">
        <Input
          id="email"
          v-model="form.email"
          type="email"
          autocomplete="username"
          :invalid="!!fieldErrors.email"
        />
      </FormField>

      <FormField
        id="password"
        label="Passwort"
        :error="fieldErrors.password"
        hint="Mindestens 12 Zeichen. Länge schützt hier mehr als Sonderzeichen."
      >
        <Input
          id="password"
          v-model="form.password"
          type="password"
          autocomplete="new-password"
          :invalid="!!fieldErrors.password"
        />
      </FormField>

      <FormField
        id="passwordRepeat"
        label="Passwort wiederholen"
        :error="fieldErrors.passwordRepeat"
      >
        <Input
          id="passwordRepeat"
          v-model="form.passwordRepeat"
          type="password"
          autocomplete="new-password"
          :invalid="!!fieldErrors.passwordRepeat"
        />
      </FormField>

      <Button type="submit" class="w-full" :loading="submitting"> Einrichten und anmelden </Button>
    </form>
  </AuthShell>
</template>
