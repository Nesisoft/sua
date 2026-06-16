/**
 * Currency registry — mirrors the `currencies` seed in docs/sua_engine_init.sql.
 * Pan-African ready; only GHS is active at launch.
 */
export interface CurrencyMeta {
  code: string;
  name: string;
  symbol: string;
  minorUnit: number;
  isActive: boolean;
}

const CURRENCIES: Record<string, CurrencyMeta> = {
  GHS: { code: 'GHS', name: 'Ghana Cedi', symbol: 'GH₵', minorUnit: 2, isActive: true },
  NGN: { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', minorUnit: 2, isActive: false },
  KES: { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', minorUnit: 2, isActive: false },
  ZAR: { code: 'ZAR', name: 'South African Rand', symbol: 'R', minorUnit: 2, isActive: false },
};

export function getCurrency(code: string): CurrencyMeta {
  const meta = CURRENCIES[code];
  if (!meta) {
    throw new Error(`Unknown currency code: ${code}`);
  }
  return meta;
}

export function isKnownCurrency(code: string): boolean {
  return code in CURRENCIES;
}

export function listCurrencies(): CurrencyMeta[] {
  return Object.values(CURRENCIES);
}
