import 'reflect-metadata'
import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import { configureApp } from './bootstrap'
import { serveFrontend } from './common/frontend'
import { CONFIG, type AppConfig } from './config/env'
import { loadDotEnv } from './config/load-dotenv'
import { buildOpenApiDocument } from './openapi/document'

async function bootstrap(): Promise<void> {
  loadDotEnv()

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true })
  const config = app.get<AppConfig>(CONFIG)

  if (config.isProduction) {
    // Hinter dem Reverse Proxy: X-Forwarded-* nur von Adressen aus privaten
    // Netzen glauben (Docker-Netz, Proxy auf demselben Host). Damit stimmen
    // req.ip und req.protocol; öffentliche Absender können sie nicht fälschen.
    app.set('trust proxy', 'loopback, linklocal, uniquelocal')
  }

  configureApp(app, config)

  if (config.frontendDir !== '') {
    serveFrontend(app, config.frontendDir)
  }

  if (!config.isProduction) {
    const { SwaggerModule } = await import('@nestjs/swagger')
    SwaggerModule.setup('api/docs', app, buildOpenApiDocument(app), {
      jsonDocumentUrl: 'api/docs/openapi.json',
    })
  }

  app.enableShutdownHooks()
  await app.listen(config.port)

  const logger = new Logger('Bootstrap')
  logger.log(`Planner-API läuft auf Port ${config.port} (${config.nodeEnv})`)
  if (!config.isProduction) {
    logger.log(`OpenAPI-Beschreibung: http://localhost:${config.port}/api/docs`)
  }
  if (!config.mail.enabled) {
    logger.log('E-Mail-Versand ist deaktiviert (kein SMTP_HOST gesetzt).')
  }
  // Der Schlüssel selbst wird nie geloggt, auch nicht gekürzt.
  if (!config.dictation.enabled) {
    logger.log('Diktat-Erfassung ist deaktiviert (kein ANTHROPIC_API_KEY).')
  }
  if (config.dictation.voice.enabled) {
    logger.log('Diktat mit Mikrofon (Deepgram) ist eingeschaltet.')
  }
  if (!config.push.enabled) {
    logger.warn('Web-Push ist deaktiviert (VAPID-Schlüssel fehlen).')
  }
}

void bootstrap()
