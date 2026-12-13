import { CurrencyCode } from '@/types/tracker';

export const MG_TAX_FACTOR = 0.9277;

export const CURRENCY_META: Record<
  CurrencyCode,
  {
    symbol: string;
    label: string;
    defaultRate: number;
    defaultGroupOnlyFee: number;
    defaultUnpackAndRepackFee: number;
  }
> = {
  GBP: {
    symbol: '£',
    label: 'Libra Esterlina (GBP)',
    defaultRate: 7.45,
    defaultGroupOnlyFee: 2.4, // £2.00 Consolidation + 20% VAT por pacote
    defaultUnpackAndRepackFee: 3.6, // £2.00 Consolidation + £1.00 Unpack + 20% VAT por pacote
  },
  USD: {
    symbol: 'US$',
    label: 'Dólar Americano (USD - UsCloser)',
    defaultRate: 5.75,
    defaultGroupOnlyFee: 0.0, // Consolidação gratuita no UsCloser
    defaultUnpackAndRepackFee: 2.5, // Taxa de serviço diluída por pacote no UsCloser
  },
  EUR: {
    symbol: '€',
    label: 'Euro (EUR)',
    defaultRate: 6.25,
    defaultGroupOnlyFee: 3.5,
    defaultUnpackAndRepackFee: 7.5,
  },
  JPY: {
    symbol: '¥',
    label: 'Iene Japonês (JPY)',
    defaultRate: 0.038,
    defaultGroupOnlyFee: 500,
    defaultUnpackAndRepackFee: 1000,
  },
  BRL: {
    symbol: 'R$',
    label: 'Real Brasileiro (BRL)',
    defaultRate: 1.0,
    defaultGroupOnlyFee: 15.0,
    defaultUnpackAndRepackFee: 35.0,
  },
};
