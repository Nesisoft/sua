import { Controller, Get } from '@nestjs/common';
import { CatalogService } from './catalog.service';

/** Public reference data. No auth — these are non-sensitive config lookups. */
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('currencies')
  currencies() {
    return this.catalog.listCurrencies();
  }

  @Get('levels')
  levels() {
    return this.catalog.listLevels();
  }

  @Get('subjects')
  subjects() {
    return this.catalog.listSubjects();
  }

  @Get('pricing-bands')
  pricingBands() {
    return this.catalog.listPricingBands();
  }

  @Get('fee-rules')
  feeRules() {
    return this.catalog.listFeeRules();
  }
}
