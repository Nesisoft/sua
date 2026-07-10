import {
  Body,
  Controller,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CatalogService } from './catalog.service';
import {
  CreateCurrencyDto,
  CreateFeeRuleDto,
  CreateLevelDto,
  CreatePricingBandDto,
  CreateSubjectDto,
  UpdateCurrencyDto,
  UpdateFeeRuleDto,
  UpdateLevelDto,
  UpdatePricingBandDto,
  UpdateSubjectDto,
} from './dto/catalog-admin.dto';

/**
 * Admin catalog management. Soft-delete only: subjects/levels/currencies toggle
 * `isActive`; pricing bands + fee rules are effective-dated (close via `effectiveTo`).
 */
@Controller('admin/catalog')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin', 'super_admin')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Post('subjects')
  createSubject(@Body() dto: CreateSubjectDto) {
    return this.catalog.createSubject(dto);
  }
  @Put('subjects/:id')
  updateSubject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSubjectDto) {
    return this.catalog.updateSubject(id, dto);
  }

  @Post('levels')
  createLevel(@Body() dto: CreateLevelDto) {
    return this.catalog.createLevel(dto);
  }
  @Put('levels/:id')
  updateLevel(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateLevelDto) {
    return this.catalog.updateLevel(id, dto);
  }

  @Post('pricing-bands')
  createPricingBand(@Body() dto: CreatePricingBandDto) {
    return this.catalog.createPricingBand(dto);
  }
  @Put('pricing-bands/:id')
  updatePricingBand(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePricingBandDto) {
    return this.catalog.updatePricingBand(id, dto);
  }

  @Post('fee-rules')
  createFeeRule(@Body() dto: CreateFeeRuleDto) {
    return this.catalog.createFeeRule(dto);
  }
  @Put('fee-rules/:id')
  updateFeeRule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFeeRuleDto) {
    return this.catalog.updateFeeRule(id, dto);
  }

  @Post('currencies')
  createCurrency(@Body() dto: CreateCurrencyDto) {
    return this.catalog.createCurrency(dto);
  }
  @Put('currencies/:code')
  updateCurrency(@Param('code') code: string, @Body() dto: UpdateCurrencyDto) {
    return this.catalog.updateCurrency(code, dto);
  }
}
