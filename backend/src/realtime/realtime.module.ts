import { Global, Module } from '@nestjs/common'
import { RealtimeBus } from './realtime-bus.service'
import { RealtimeController } from './realtime.controller'
import { RealtimeService } from './realtime.service'
import { SseRegistryService } from './sse-registry.service'

/** Global: die Automatisierung stellt darüber Termin-Vorschläge zu. */
@Global()
@Module({
  controllers: [RealtimeController],
  providers: [RealtimeBus, SseRegistryService, RealtimeService],
  exports: [RealtimeService, SseRegistryService],
})
export class RealtimeModule {}
