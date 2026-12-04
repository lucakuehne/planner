import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CapacityProfile } from './capacity-profile.entity'
import { CapacitySlot } from './capacity-slot.entity'
import { CapacityController } from './capacity.controller'
import { CapacityService } from './capacity.service'

/** Global: die Kalenderabfrage braucht das Profil fuer ihre Tageskennzahlen. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([CapacityProfile, CapacitySlot])],
  controllers: [CapacityController],
  providers: [CapacityService],
  exports: [CapacityService],
})
export class CapacityModule {}
