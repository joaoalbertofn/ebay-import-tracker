import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearExchangeRateCache,
  fetchLiveExchangeRate,
} from '@/lib/services/exchangeRateService';
import { CURRENCY_META } from '@/lib/domain/constants';

describe('exchangeRateService', () => {
  beforeEach(() => {
    clearExchangeRateCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('retorna 1.0 imediatamente para BRL sem chamar rede', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLiveExchangeRate('BRL');
    expect(res.rate).toBe(1.0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('armazena em cache a cotação obtida da AwesomeAPI e evita chamadas repetidas', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ GBPBRL: { bid: '7.6543' } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchLiveExchangeRate('GBP');
    const second = await fetchLiveExchangeRate('GBP');

    expect(first.rate).toBe(7.6543);
    expect(first.source).toBe('AwesomeAPI (Comercial)');
    expect(second.rate).toBe(7.6543);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('faz fallback para ExchangeRate-API quando AwesomeAPI falha', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ rates: { BRL: 5.8123 } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLiveExchangeRate('USD');
    expect(res.rate).toBe(5.8123);
    expect(res.source).toBe('ExchangeRate-API');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retorna taxa de referência sem cachear quando ambos os provedores falham', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLiveExchangeRate('EUR');
    expect(res.rate).toBe(CURRENCY_META.EUR.defaultRate);
    expect(res.source).toBe('Cotação Automática de Referência');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
