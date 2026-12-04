import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Tag, Taggable } from './tag.entity'
import { TagsController } from './tags.controller'
import { TagsService } from './tags.service'

/** Global: Aufgaben und Termine setzen beide Tags. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Tag, Taggable])],
  controllers: [TagsController],
  providers: [TagsService],
  exports: [TagsService],
})
export class TagsModule {}
