import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  CalendarException,
  Currency,
  CurriculumLevel,
  FeeRule,
  PricingBand,
  Subject,
} from '../database/entities';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Currency,
      CurriculumLevel,
      Subject,
      PricingBand,
      FeeRule,
      CalendarException,
    ]),
  ],
  controllers: [CatalogController],
  providers: [CatalogService],
})
export class CatalogModule {}
