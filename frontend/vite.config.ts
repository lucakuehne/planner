import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      // Bewusst KEIN Offline-Betrieb: nur die App-Hülle wird
      // zwischengespeichert. Echte Offline-Fähigkeit würde eine
      // Konfliktauflösung erzwingen, die nicht Teil des Umfangs ist.
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallbackDenylist: [/^\/api/],
        runtimeCaching: [],
      },
      manifest: {
        name: 'Planner',
        short_name: 'Planner',
        description: 'Aufgaben und Termine in einer Planung',
        lang: 'de-CH',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#0f172a',
        // Vorerst das SVG. Die PNG- und Maskable-Varianten fuer iOS und
        // Android-Startbildschirme gehoeren zu Stufe 5 (Benachrichtigungen
        // und PWA) - eine native Bildbibliothek dafuer jetzt einzuziehen
        // waere verfrueht.
        icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' }],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // Gleiche Herkunft in der Entwicklung: dadurch verhalten sich Cookies
      // und die Herkunftsprüfung genauso wie hinter Caddy im Betrieb.
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
    },
  },
})
