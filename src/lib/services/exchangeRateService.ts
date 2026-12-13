import { CURRENCY_META } from '@/lib/domain/constants';
import { CurrencyCode } from '@/types/tracker';

export interface LiveExchangeRateResult {
  rate: number;
  source: string;
  timestamp: string;
}

const EXCHANGE_RATE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutos
const EXCHANGE_RATE_TIMEOUT_MS = 4000;

interface CachedRateEntry {
  result: LiveExchangeRateResult;
  expiresAt: number;
}

const rateCache = new Map<CurrencyCode, CachedRateEntry>();
const inFlightRequests = new Map<
  CurrencyCode,
  Promise<LiveExchangeRateResult>
>();

export function clearExchangeRateCache(): void {
  rateCache.clear();
  inFlightRequests.clear();
}

function getCurrentTimestamp(): string {
  return new Date().toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function fetchExchangeRateUncached(
  currency: CurrencyCode
): Promise<{ result: LiveExchangeRateResult; cacheable: boolean }> {
  try {
    const response = await fetch(
      `https://economia.awesomeapi.com.br/json/last/${currency}-BRL`,
      {
        cache: 'no-store',
        signal: AbortSignal.timeout(EXCHANGE_RATE_TIMEOUT_MS),
      }
    );
    if (response.ok) {
      const data = await response.json();
      const pairKey = `${currency}BRL`;
      if (data[pairKey] && data[pairKey].bid) {
        return {
          cacheable: true,
          result: {
            rate: Number(parseFloat(data[pairKey].bid).toFixed(4)),
            source: 'AwesomeAPI (Comercial)',
            timestamp: getCurrentTimestamp(),
          },
        };
      }
    }
  } catch {
    // Continua para o fallback se a AwesomeAPI falhar ou expirar timeout
  }

  try {
    const fallbackRes = await fetch(
      `https://open.er-api.com/v6/latest/${currency}`,
      {
        cache: 'no-store',
        signal: AbortSignal.timeout(EXCHANGE_RATE_TIMEOUT_MS),
      }
    );
    if (fallbackRes.ok) {
      const fallbackData = await fallbackRes.json();
      if (fallbackData?.rates?.BRL) {
        return {
          cacheable: true,
          result: {
            rate: Number(Number(fallbackData.rates.BRL).toFixed(4)),
            source: 'ExchangeRate-API',
            timestamp: getCurrentTimestamp(),
          },
        };
      }
    }
  } catch {
    // Retorna cotação padrão se offline
  }

  return {
    cacheable: false,
    result: {
      rate: CURRENCY_META[currency].defaultRate,
      source: 'Cotação Automática de Referência',
      timestamp: getCurrentTimestamp(),
    },
  };
}

/**
 * Busca a cotação comercial atual da moeda para BRL usando AwesomeAPI (dados públicos em tempo real),
 * com cache em memória (TTL 10 min), deduplicação de requisições concorrentes, timeout de 4s
 * e fallback automático para Open Exchange Rates.
 */
export async function fetchLiveExchangeRate(
  currency: CurrencyCode,
  options?: { forceRefresh?: boolean }
): Promise<LiveExchangeRateResult> {
  if (currency === 'BRL') {
    return {
      rate: 1.0,
      source: 'Moeda Nacional',
      timestamp: getCurrentTimestamp(),
    };
  }

  if (!options?.forceRefresh) {
    const cached = rateCache.get(currency);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const existingPromise = inFlightRequests.get(currency);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const requestPromise = fetchExchangeRateUncached(currency)
    .then(({ result, cacheable }) => {
      if (cacheable) {
        rateCache.set(currency, {
          result,
          expiresAt: Date.now() + EXCHANGE_RATE_CACHE_TTL_MS,
        });
      }
      return result;
    })
    .finally(() => {
      inFlightRequests.delete(currency);
    });

  inFlightRequests.set(currency, requestPromise);
  return requestPromise;
}
