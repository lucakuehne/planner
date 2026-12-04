import { Global, Module } from '@nestjs/common'
import { CONFIG, loadConfig, type AppConfig } from './env'
import { loadDotEnv } from './load-dotenv'

/**
 * Konfiguration wird EINMAL beim Start geprueft und als Wert bereitgestellt.
 *
 * Bewusst ohne @nestjs/config: dessen `get()` liefert Strings und optionale
 * Werte, wodurch jede Abfragestelle erneut prueft oder eben nicht. Hier gibt
 * es ein einziges typisiertes Objekt.
 */
@Global()
@Module({
  providers: [
    {
      provide: CONFIG,
      useFactory: (): AppConfig => {
        loadDotEnv()
        return loadConfig()
      },
    },
  ],
  exports: [CONFIG],
})
export class AppConfigModule {}
