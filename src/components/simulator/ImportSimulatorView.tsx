'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { SignInButton, UserButton, useUser } from '@clerk/nextjs';
import {
  ArrowLeft,
  Calculator,
  Database,
  Disc3,
  Info,
  Loader2,
  Package,
  RefreshCw,
  Scale,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  ConsolidationMode,
  CurrencyCode,
  MediaType,
} from '@/types/tracker';
import { useTrackerData } from '@/hooks/useTrackerData';
import {
  CURRENCY_META,
  fetchLiveExchangeRate,
  formatBrl,
  formatOriginalCurrency,
  formatWeightKg,
} from '@/lib/calculations';
import {
  ORIGIN_COUNTRY_MAP_META,
  getForwardersSortedForCurrency,
} from '@/lib/domain/forwarders';
import { simulateImportCost } from '@/lib/domain/importSimulator';

const SIMULATOR_CURRENCIES: CurrencyCode[] = ['GBP', 'USD', 'EUR', 'JPY'];

const CONSOLIDATION_OPTIONS: Array<{
  value: ConsolidationMode;
  label: string;
  description: string;
}> = [
  {
    value: 'direct',
    label: 'Envio direto',
    description: '1 pacote único, sem taxa de consolidação',
  },
  {
    value: 'group_only',
    label: 'Só agrupar',
    description: 'Mantém caixas originais agrupadas',
  },
  {
    value: 'unpack_and_repack',
    label: 'Desempacotar',
    description: 'Retira embalagens para reduzir peso',
  },
];

function formatPercent(rate: number): string {
  return `${(rate * 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

export function ImportSimulatorView() {
  const { isLoaded: isAuthLoaded, isSignedIn, user } = useUser();
  const currentUserId = user?.id || null;

  const { shipments, cdItems, isHydrated } = useTrackerData({
    isAuthLoaded,
    isSignedIn: Boolean(isSignedIn),
    currentUserId,
  });

  // Estado do formulário (inicia com o cenário de exemplo: 4 CDs no UK via Send2Hub)
  const [currency, setCurrency] = useState<CurrencyCode>('GBP');
  const [forwarderId, setForwarderId] = useState<string>('send2hub');
  const [mediaType, setMediaType] = useState<MediaType>('cd');
  const [quantityStr, setQuantityStr] = useState<string>('4');
  const [discsPerItemStr, setDiscsPerItemStr] = useState<string>('1');
  const [priceInputMode, setPriceInputMode] = useState<'total' | 'unit'>('total');
  const [priceStr, setPriceStr] = useState<string>('20');
  const [weightKgStr, setWeightKgStr] = useState<string>('');
  const [internalShippingStr, setInternalShippingStr] = useState<string>('0');
  const [consolidationMode, setConsolidationMode] =
    useState<ConsolidationMode>('unpack_and_repack');
  const [sourcePackagesCountStr, setSourcePackagesCountStr] =
    useState<string>('2');
  const [intlShippingOverrideStr, setIntlShippingOverrideStr] =
    useState<string>('');

  // Câmbio ao vivo
  const [exchangeRateStr, setExchangeRateStr] = useState<string>(
    String(CURRENCY_META.GBP.defaultRate)
  );
  const [exchangeRateMeta, setExchangeRateMeta] = useState<string>(
    'Cotação de referência'
  );
  const [isLoadingRate, setIsLoadingRate] = useState<boolean>(false);

  const loadExchangeRate = async (
    targetCurrency: CurrencyCode,
    forceRefresh: boolean = false
  ) => {
    setIsLoadingRate(true);
    try {
      const res = await fetchLiveExchangeRate(targetCurrency, { forceRefresh });
      setExchangeRateStr(String(res.rate));
      setExchangeRateMeta(`${res.source} • ${res.timestamp}`);
    } finally {
      setIsLoadingRate(false);
    }
  };

  useEffect(() => {
    void loadExchangeRate(currency, false);
  }, [currency]);

  const sortedForwarders = useMemo(
    () => getForwardersSortedForCurrency(currency),
    [currency]
  );

  const handleCurrencyChange = (nextCurrency: CurrencyCode) => {
    setCurrency(nextCurrency);
    const matching = getForwardersSortedForCurrency(nextCurrency);
    if (matching.length > 0 && matching[0].currency === nextCurrency) {
      setForwarderId(matching[0].id);
    }
    setIntlShippingOverrideStr('');
  };

  const parsedQuantity = Math.max(1, parseInt(quantityStr, 10) || 1);
  const parsedDiscsPerItem = Math.max(1, parseInt(discsPerItemStr, 10) || 1);
  const parsedPrice = Math.max(0, parseFloat(priceStr.replace(',', '.')) || 0);
  const itemsTotalOriginal =
    priceInputMode === 'total' ? parsedPrice : parsedPrice * parsedQuantity;
  const parsedWeightKg = parseFloat(weightKgStr.replace(',', '.'));
  const parsedInternalShipping = Math.max(
    0,
    parseFloat(internalShippingStr.replace(',', '.')) || 0
  );
  const parsedSourcePackages = Math.max(
    1,
    parseInt(sourcePackagesCountStr, 10) || 1
  );
  const parsedExchangeRate =
    parseFloat(exchangeRateStr.replace(',', '.')) ||
    CURRENCY_META[currency].defaultRate;
  const parsedIntlOverride =
    intlShippingOverrideStr.trim() !== ''
      ? parseFloat(intlShippingOverrideStr.replace(',', '.'))
      : undefined;

  const simulation = useMemo(
    () =>
      simulateImportCost(
        {
          currency,
          forwarderId,
          mediaType,
          quantity: parsedQuantity,
          discsPerItem: parsedDiscsPerItem,
          itemsTotalOriginal,
          weightKg:
            Number.isFinite(parsedWeightKg) && parsedWeightKg > 0
              ? parsedWeightKg
              : undefined,
          internalShippingOriginal: parsedInternalShipping,
          consolidationMode,
          sourcePackagesCount: parsedSourcePackages,
          exchangeRate: parsedExchangeRate,
          intlShippingOverrideOriginal:
            parsedIntlOverride !== undefined &&
            Number.isFinite(parsedIntlOverride) &&
            parsedIntlOverride >= 0
              ? parsedIntlOverride
              : undefined,
        },
        shipments,
        cdItems
      ),
    [
      currency,
      forwarderId,
      mediaType,
      parsedQuantity,
      parsedDiscsPerItem,
      itemsTotalOriginal,
      parsedWeightKg,
      parsedInternalShipping,
      consolidationMode,
      parsedSourcePackages,
      parsedExchangeRate,
      parsedIntlOverride,
      shipments,
      cdItems,
    ]
  );

  const currencySymbol = CURRENCY_META[currency].symbol;
  const mediaLabelSingular = mediaType === 'vinyl' ? 'Vinil' : 'CD';
  const mediaLabelPlural = mediaType === 'vinyl' ? 'Vinis' : 'CDs';
  const avgInternalForCurrency =
    simulation.historicalMetrics.avgInternalShippingByCurrency[currency];

  const shareOfMgTotal = (brlValue: number) => {
    if (simulation.totalWithMgTaxBrl <= 0) return '0%';
    return `${Math.round((brlValue / simulation.totalWithMgTaxBrl) * 100)}%`;
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Header compacto */}
      <header className="border-b border-slate-800/80 bg-slate-900/85 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar ao Tracker</span>
            </Link>

            <div className="hidden sm:block h-4 w-px bg-slate-800" />

            <div className="flex items-center gap-2 min-w-0">
              <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-sm shadow-emerald-500/20 shrink-0">
                <Calculator className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                  Simulador de Custo de Importação
                </h1>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-950/90 border border-slate-800 px-2.5 py-1 text-[11px] text-slate-300">
              <Database className="w-3.5 h-3.5 text-indigo-400" />
              {!isHydrated ? (
                <span>Carregando histórico...</span>
              ) : (
                <span>
                  <strong className="text-white">
                    {simulation.historicalMetrics.totalShipmentsCount}
                  </strong>{' '}
                  importações •{' '}
                  <strong className="text-emerald-400">
                    {simulation.historicalMetrics.taxedShipmentsCount}
                  </strong>{' '}
                  DITs reais
                </span>
              )}
            </div>

            {isAuthLoaded && isSignedIn ? (
              <UserButton />
            ) : isAuthLoaded ? (
              <SignInButton mode="modal">
                <button
                  type="button"
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
                >
                  Entrar
                </button>
              </SignInButton>
            ) : null}
          </div>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* COLUNA ESQUERDA: Parâmetros da Simulação */}
          <section className="lg:col-span-5 space-y-5">
            {/* Bloco 1: País e Redirecionador */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Package className="w-4 h-4 text-indigo-400" />
                  1. Origem e Redirecionador
                </h2>
                <span className="text-[11px] text-slate-400">
                  Faixas por redirecionador
                </span>
              </div>

              {/* País / Moeda */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  País / Moeda da Compra no eBay
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SIMULATOR_CURRENCIES.map((code) => {
                    const meta = ORIGIN_COUNTRY_MAP_META[code];
                    const isSelected = currency === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => handleCurrencyChange(code)}
                        className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          isSelected
                            ? 'border-indigo-500 bg-indigo-500/15 text-white shadow-sm'
                            : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        }`}
                      >
                        <span className="text-xs font-bold">
                          {meta.flag} {code}
                        </span>
                        <span className="text-[10px] text-slate-400 truncate w-full">
                          {meta.countryName}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Redirecionador */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Redirecionador
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {sortedForwarders.map((fwd) => {
                    const isSelected = forwarderId === fwd.id;
                    const isCurrencyMatch = fwd.currency === currency;
                    return (
                      <button
                        key={fwd.id}
                        type="button"
                        onClick={() => {
                          setForwarderId(fwd.id);
                          if (fwd.currency !== currency) {
                            setCurrency(fwd.currency);
                          }
                          setIntlShippingOverrideStr('');
                        }}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500/70 bg-emerald-500/10 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm">{fwd.flag}</span>
                            <span className="text-xs font-bold truncate">
                              {fwd.name}
                            </span>
                            {!isCurrencyMatch && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                {fwd.currency}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            {fwd.feeSummaryLabel}
                          </p>
                        </div>
                        <span
                          className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                            isSelected ? fwd.dotClass : 'bg-slate-700'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Bloco 2: Itens, Preço e Peso */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Disc3 className="w-4 h-4 text-purple-400" />
                2. Produtos e Peso do Pacote
              </h2>

              {/* Tipo de mídia */}
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'cd', label: '💿 CDs (~130g/un)' },
                    { id: 'vinyl', label: '🎵 Vinis / LPs (~300g/un)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMediaType(opt.id)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                      mediaType === opt.id
                        ? 'border-purple-500 bg-purple-500/15 text-white'
                        : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Quantidade e Discos por item */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="sim-qty"
                    className="block text-xs font-medium text-slate-300 mb-1"
                  >
                    Quantidade de {mediaLabelPlural}
                  </label>
                  <input
                    id="sim-qty"
                    type="number"
                    min={1}
                    max={200}
                    value={quantityStr}
                    onChange={(e) => setQuantityStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sim-discs"
                    className="block text-xs font-medium text-slate-300 mb-1"
                  >
                    Discos por {mediaLabelSingular}
                  </label>
                  <input
                    id="sim-discs"
                    type="number"
                    min={1}
                    max={20}
                    value={discsPerItemStr}
                    onChange={(e) => setDiscsPerItemStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Preço no eBay */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="sim-price"
                    className="text-xs font-medium text-slate-300"
                  >
                    Preço dos itens no eBay ({currencySymbol})
                  </label>
                  <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setPriceInputMode('total')}
                      className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                        priceInputMode === 'total'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Total do lote
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriceInputMode('unit')}
                      className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                        priceInputMode === 'unit'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Por unidade
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                    {currencySymbol}
                  </span>
                  <input
                    id="sim-price"
                    type="number"
                    min={0}
                    step="0.01"
                    value={priceStr}
                    onChange={(e) => setPriceStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 pl-10 pr-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                {priceInputMode === 'unit' && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    Total dos {parsedQuantity} {mediaLabelPlural.toLowerCase()}:{' '}
                    <span className="font-mono text-slate-200">
                      {formatOriginalCurrency(itemsTotalOriginal, currency)}
                    </span>
                  </p>
                )}
              </div>

              {/* Peso (kg) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="sim-weight"
                    className="text-xs font-medium text-slate-300 flex items-center gap-1.5"
                  >
                    <Scale className="w-3.5 h-3.5 text-sky-400" />
                    Peso total em kg (opcional)
                  </label>
                  {weightKgStr.trim() !== '' && (
                    <button
                      type="button"
                      onClick={() => setWeightKgStr('')}
                      className="text-[10px] text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      Usar peso autoestimado
                    </button>
                  )}
                </div>
                <input
                  id="sim-weight"
                  type="number"
                  min={0.05}
                  step="0.05"
                  placeholder={`Autoestimado: ${simulation.estimatedAutoWeightKg.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} kg`}
                  value={weightKgStr}
                  onChange={(e) => setWeightKgStr(e.target.value)}
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  {simulation.isWeightEstimated
                    ? `Peso autoestimado (${formatWeightKg(simulation.effectiveWeightKg)})`
                    : `Peso informado (${formatWeightKg(simulation.effectiveWeightKg)})`}{' '}
                  → degrau tarifado:{' '}
                  <strong className="text-sky-300">
                    {simulation.billedWeightKg.toLocaleString('pt-BR', {
                      minimumFractionDigits: 1,
                    })}{' '}
                    kg
                  </strong>
                  {simulation.historicalMetrics.avgGramsPerDisc && (
                    <span>
                      {' '}
                      • média do seu banco:{' '}
                      {simulation.historicalMetrics.avgGramsPerDisc}g/disco
                    </span>
                  )}
                </p>
              </div>
            </div>

            {/* Bloco 3: Frete Interno, Consolidação e Câmbio */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-white">
                3. Frete Interno, Consolidação e Câmbio
              </h2>

              {/* Frete Interno no eBay */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="sim-internal-ship"
                    className="text-xs font-medium text-slate-300"
                  >
                    Frete interno no eBay até o redirecionador ({currencySymbol})
                  </label>
                  {avgInternalForCurrency !== undefined &&
                    avgInternalForCurrency > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setInternalShippingStr(String(avgInternalForCurrency))
                        }
                        className="text-[10px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
                      >
                        Usar média ({formatOriginalCurrency(avgInternalForCurrency, currency)})
                      </button>
                    )}
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                    {currencySymbol}
                  </span>
                  <input
                    id="sim-internal-ship"
                    type="number"
                    min={0}
                    step="0.01"
                    value={internalShippingStr}
                    onChange={(e) => setInternalShippingStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 pl-10 pr-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Modo de Consolidação */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Modo de envio no redirecionador
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {CONSOLIDATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setConsolidationMode(opt.value)}
                      title={opt.description}
                      className={`rounded-xl border px-2 py-2 text-xs font-semibold text-center transition cursor-pointer ${
                        consolidationMode === opt.value
                          ? 'border-indigo-500 bg-indigo-500/15 text-white'
                          : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {consolidationMode !== 'direct' && (
                  <div className="mt-3">
                    <label
                      htmlFor="sim-pkg-count"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Quantos pacotes do eBay serão consolidados?
                    </label>
                    <input
                      id="sim-pkg-count"
                      type="number"
                      min={1}
                      max={50}
                      value={sourcePackagesCountStr}
                      onChange={(e) =>
                        setSourcePackagesCountStr(e.target.value)
                      }
                      className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {/* Câmbio ao vivo + Override opcional de frete internacional */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="sim-fx"
                      className="text-xs font-medium text-slate-300"
                    >
                      Câmbio (1 {currency} → BRL)
                    </label>
                    <button
                      type="button"
                      onClick={() => void loadExchangeRate(currency, true)}
                      disabled={isLoadingRate}
                      className="inline-flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingRate ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      Atualizar
                    </button>
                  </div>
                  <input
                    id="sim-fx"
                    type="number"
                    min={0.001}
                    step="0.01"
                    value={exchangeRateStr}
                    onChange={(e) => setExchangeRateStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-500 mt-1 truncate">
                    {exchangeRateMeta}
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="sim-intl-override"
                      className="text-xs font-medium text-slate-300"
                    >
                      Frete intl. manual (opcional)
                    </label>
                    {intlShippingOverrideStr.trim() !== '' && (
                      <button
                        type="button"
                        onClick={() => setIntlShippingOverrideStr('')}
                        className="text-[10px] text-amber-400 hover:text-amber-300 cursor-pointer"
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                      {currencySymbol}
                    </span>
                    <input
                      id="sim-intl-override"
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder={`Auto: ${simulation.intlShipping.amountOriginal.toFixed(2)}`}
                      value={intlShippingOverrideStr}
                      onChange={(e) =>
                        setIntlShippingOverrideStr(e.target.value)
                      }
                      className="w-full rounded-xl border border-slate-700/80 bg-slate-950 pl-10 pr-3 py-2 text-sm font-mono text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Deixe vazio para usar a faixa do redirecionador
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* COLUNA DIREITA: Resultado e Transparência Histórica */}
          <section className="lg:col-span-7 space-y-5">
            {/* Cards Principais (Híbrido: MG 92,77% vs Histórico Real de DITs) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Card 1: Padrão MG */}
              <div className="rounded-2xl border border-indigo-500/40 bg-gradient-to-br from-indigo-950/60 via-slate-900 to-slate-900 p-5 shadow-lg">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                    Estimativa Padrão MG (92,77%)
                  </span>
                  <span className="rounded-full bg-indigo-500/20 border border-indigo-400/30 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
                    Regra do App
                  </span>
                </div>

                <div className="text-3xl font-black font-mono text-white tracking-tight">
                  {formatBrl(simulation.totalWithMgTaxBrl)}
                </div>

                <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    Custo final por {mediaLabelSingular}:
                  </span>
                  <span className="text-base font-bold font-mono text-emerald-400">
                    {formatBrl(simulation.costPerItemWithMgTaxBrl)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Sem imposto (até chegar no BR):</span>
                  <span className="font-mono text-slate-300">
                    {formatBrl(simulation.subtotalBeforeTaxBrl)} (
                    {formatBrl(simulation.costPerItemBeforeTaxBrl)}/un)
                  </span>
                </div>
              </div>

              {/* Card 2: Média Real das DITs do Banco */}
              <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-950/35 via-slate-900 to-slate-900 p-5 shadow-lg">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                    Estimativa Real (DITs do Banco)
                  </span>
                  <span className="rounded-full bg-amber-500/15 border border-amber-400/30 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                    {simulation.historicalTax
                      ? `${simulation.historicalTax.sampleCount} DITs reais`
                      : 'Sem DITs ainda'}
                  </span>
                </div>

                {simulation.historicalTax &&
                simulation.totalWithHistoricalAvgTaxBrl !== null &&
                simulation.costPerItemWithHistoricalAvgTaxBrl !== null &&
                simulation.totalWithHistoricalMinTaxBrl !== null &&
                simulation.totalWithHistoricalMaxTaxBrl !== null ? (
                  <>
                    <div className="text-3xl font-black font-mono text-white tracking-tight">
                      {formatBrl(simulation.totalWithHistoricalAvgTaxBrl)}
                    </div>
                    <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                      <span className="text-slate-400">
                        Custo médio por {mediaLabelSingular}:
                      </span>
                      <span className="text-base font-bold font-mono text-amber-300">
                        {formatBrl(simulation.costPerItemWithHistoricalAvgTaxBrl)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>Faixa histórica (mín – máx):</span>
                      <span className="font-mono text-slate-300">
                        {formatBrl(simulation.totalWithHistoricalMinTaxBrl)} –{' '}
                        {formatBrl(simulation.totalWithHistoricalMaxTaxBrl)}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="py-3 text-xs text-slate-400 leading-relaxed">
                    Nenhuma importação com imposto real (DIT confirmada) foi
                    registrada no banco ainda. Assim que você registrar os
                    valores reais das DITs, a faixa histórica aparecerá aqui
                    automaticamente.
                  </div>
                )}
              </div>
            </div>

            {/* Tabela de Composição de Custos */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white">
                  Composição Detalhada dos Custos
                </h2>
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-[11px] text-slate-300">
                  <span>{simulation.forwarder?.flag || '🌍'}</span>
                  <span className="font-semibold">
                    {simulation.forwarder?.name || simulation.forwarderId}
                  </span>
                  <span className="text-slate-500">•</span>
                  <span className="text-sky-300">
                    {simulation.intlShipping.tierLabel}
                  </span>
                </span>
              </div>

              <div className="divide-y divide-slate-800/70 text-xs sm:text-sm">
                {/* Produtos */}
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium text-slate-200">
                      Produtos no eBay ({simulation.quantity}{' '}
                      {simulation.quantity === 1
                        ? mediaLabelSingular
                        : mediaLabelPlural}
                      {simulation.discsPerItem > 1
                        ? ` • ${simulation.totalPhysicalDiscs} discos`
                        : ''}
                      )
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatOriginalCurrency(
                        simulation.itemsTotalOriginal / simulation.quantity,
                        currency
                      )}{' '}
                      por {mediaLabelSingular.toLowerCase()}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-white">
                      {formatBrl(simulation.itemsTotalBrl)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatOriginalCurrency(
                        simulation.itemsTotalOriginal,
                        currency
                      )}{' '}
                      • {shareOfMgTotal(simulation.itemsTotalBrl)}
                    </div>
                  </div>
                </div>

                {/* Frete Interno */}
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium text-slate-200">
                      Frete Interno (eBay → Redirecionador)
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Entrega doméstica até o armazém
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-white">
                      {formatBrl(simulation.internalShippingBrl)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatOriginalCurrency(
                        simulation.internalShippingOriginal,
                        currency
                      )}{' '}
                      • {shareOfMgTotal(simulation.internalShippingBrl)}
                    </div>
                  </div>
                </div>

                {/* Taxa do Redirecionador */}
                <div className="px-5 py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-medium text-slate-200">
                      Taxa do Redirecionador (
                      {simulation.forwarder?.name || simulation.forwarderId})
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {simulation.consolidationMode === 'direct'
                        ? 'Envio direto (sem consolidação)'
                        : `${
                            simulation.consolidationMode === 'group_only'
                              ? 'Só agrupar'
                              : 'Desempacotar e reembalar'
                          } • ${simulation.sourcePackagesCount} ${
                            simulation.sourcePackagesCount === 1
                              ? 'pacote'
                              : 'pacotes'
                          }`}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-white">
                      {formatBrl(simulation.forwarderFeeBrl)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatOriginalCurrency(
                        simulation.forwarderFeeOriginal,
                        currency
                      )}{' '}
                      • {shareOfMgTotal(simulation.forwarderFeeBrl)}
                    </div>
                  </div>
                </div>

                {/* Frete Internacional */}
                <div className="px-5 py-3 flex items-center justify-between gap-4 bg-sky-950/15">
                  <div>
                    <div className="font-medium text-white flex items-center gap-2 flex-wrap">
                      <span>Frete Internacional para o Brasil</span>
                      <span className="rounded bg-sky-500/15 border border-sky-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                        {simulation.intlShipping.source ===
                        'historico_redirecionador'
                          ? `Média real (${simulation.intlShipping.historicalMatchCount} envios)`
                          : simulation.intlShipping.source === 'manual'
                          ? 'Manual'
                          : 'Tabela da faixa'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {simulation.intlShipping.tierLabel} •{' '}
                      {formatBrl(
                        simulation.intlShipping.amountBrl / simulation.quantity
                      )}
                      /{mediaLabelSingular.toLowerCase()}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-sky-300">
                      {formatBrl(simulation.intlShipping.amountBrl)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatOriginalCurrency(
                        simulation.intlShipping.amountOriginal,
                        currency
                      )}{' '}
                      • {shareOfMgTotal(simulation.intlShipping.amountBrl)}
                    </div>
                  </div>
                </div>

                {/* Imposto MG 92,77% */}
                <div className="px-5 py-3 flex items-center justify-between gap-4 bg-indigo-950/15">
                  <div>
                    <div className="font-medium text-indigo-200">
                      Imposto Estimado MG ({formatPercent(simulation.taxMgRate)})
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Fator padrão MG_TAX_FACTOR sobre o valor dos produtos em
                      BRL
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-semibold text-indigo-300">
                      {formatBrl(simulation.taxMgBrl)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {shareOfMgTotal(simulation.taxMgBrl)} do total
                    </div>
                  </div>
                </div>

                {/* Imposto Histórico Real */}
                {simulation.historicalTax && (
                  <div className="px-5 py-3 flex items-center justify-between gap-4 bg-amber-950/15">
                    <div>
                      <div className="font-medium text-amber-200 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                        <span>
                          Imposto Médio Real do Banco (
                          {formatPercent(simulation.historicalTax.avgRateOnItems)}
                          )
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Faixa real nas {simulation.historicalTax.sampleCount}{' '}
                        DITs pagas:{' '}
                        {formatPercent(simulation.historicalTax.minRateOnItems)}{' '}
                        a{' '}
                        {formatPercent(simulation.historicalTax.maxRateOnItems)}{' '}
                        sobre os produtos
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <div className="font-semibold text-amber-300">
                        {formatBrl(simulation.historicalTax.avgBrl)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {formatBrl(simulation.historicalTax.minBrl)} –{' '}
                        {formatBrl(simulation.historicalTax.maxBrl)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Bloco de Referência & Comparação com a Coleção */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Info className="w-4 h-4 text-indigo-400" />
                <span>Referência do Seu Histórico de Importações</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                {/* Média da coleção */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="text-slate-400 mb-1">
                    Média da coleção ({simulation.historicalMetrics.totalItemsCount}{' '}
                    itens)
                  </div>
                  <div className="text-base font-bold font-mono text-white">
                    {simulation.historicalMetrics.avgFinalCostPerItemBrl !== null
                      ? formatBrl(
                          simulation.historicalMetrics.avgFinalCostPerItemBrl
                        )
                      : '—'}
                  </div>
                  {simulation.deltaVsCollectionAvgBrl !== null && (
                    <div
                      className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold ${
                        simulation.deltaVsCollectionAvgBrl <= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {simulation.deltaVsCollectionAvgBrl <= 0 ? (
                        <TrendingDown className="w-3.5 h-3.5" />
                      ) : (
                        <TrendingUp className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {simulation.deltaVsCollectionAvgBrl <= 0
                          ? `${formatBrl(
                              Math.abs(simulation.deltaVsCollectionAvgBrl)
                            )} abaixo da média`
                          : `${formatBrl(
                              simulation.deltaVsCollectionAvgBrl
                            )} acima da média`}
                      </span>
                    </div>
                  )}
                </div>

                {/* Taxa efetiva sobre Produtos + Frete */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="text-slate-400 mb-1">
                    Imposto real / (Produtos + Frete)
                  </div>
                  <div className="text-base font-bold font-mono text-amber-300">
                    {simulation.historicalMetrics
                      .avgTaxRateOnItemsPlusShipping !== null
                      ? formatPercent(
                          simulation.historicalMetrics
                            .avgTaxRateOnItemsPlusShipping
                        )
                      : '—'}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    Média nas{' '}
                    {simulation.historicalMetrics.taxedShipmentsCount} DITs
                    pagas
                  </div>
                </div>

                {/* Custo por disco físico */}
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="text-slate-400 mb-1">
                    Custo por disco físico (MG)
                  </div>
                  <div className="text-base font-bold font-mono text-indigo-300">
                    {formatBrl(simulation.costPerDiscWithMgTaxBrl)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {simulation.totalPhysicalDiscs}{' '}
                    {simulation.totalPhysicalDiscs === 1 ? 'disco' : 'discos'}{' '}
                    no total
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
