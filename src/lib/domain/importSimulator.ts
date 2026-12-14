import {
  CDItem,
  ConsolidationMode,
  CurrencyCode,
  MediaType,
  Shipment,
} from '@/types/tracker';
import {
  CURRENCY_META,
  MG_TAX_FACTOR,
  calculateAllShipmentSummaries,
} from '@/lib/calculations';
import { calculateConsolidationFee } from '@/lib/domain/consolidation';
import {
  DEFAULT_ESTIMATED_GRAMS_PER_DISC,
  ForwarderService,
  getBilledWeight100gKg,
  getEstimatedIntlShippingForWeight,
  getEstimatedItemWeightGrams,
} from '@/lib/domain/consolidationAdvisor';
import {
  ForwarderConfig,
  getForwarderById,
} from '@/lib/domain/forwarders';

export interface HistoricalImportMetrics {
  totalShipmentsCount: number;
  totalItemsCount: number;
  taxedShipmentsCount: number;
  avgTaxRateOnItems: number | null;
  minTaxRateOnItems: number | null;
  maxTaxRateOnItems: number | null;
  avgTaxRateOnItemsPlusShipping: number | null;
  avgGramsPerDisc: number | null;
  avgInternalShippingByCurrency: Partial<Record<CurrencyCode, number>>;
  avgFinalCostPerItemBrl: number | null;
  shipmentsWithWeightCount: number;
  shipmentsWithIntlShippingCount: number;
}

export interface ForwarderShippingEstimate {
  amountOriginal: number;
  amountBrl: number;
  billedWeightKg: number;
  tierLabel: string;
  source: 'historico_redirecionador' | 'tabela_redirecionador' | 'manual';
  historicalMatchCount: number;
}

export interface HistoricalTaxEstimate {
  sampleCount: number;
  avgRateOnItems: number;
  minRateOnItems: number;
  maxRateOnItems: number;
  avgBrl: number;
  minBrl: number;
  maxBrl: number;
}

export interface ImportSimulationInput {
  currency: CurrencyCode;
  forwarderId: string;
  mediaType: MediaType;
  quantity: number;
  discsPerItem?: number;
  itemsTotalOriginal: number;
  weightKg?: number;
  internalShippingOriginal?: number;
  consolidationMode: ConsolidationMode;
  sourcePackagesCount?: number;
  exchangeRate?: number;
  intlShippingOverrideOriginal?: number;
}

export interface ImportSimulationResult {
  currency: CurrencyCode;
  forwarder?: ForwarderConfig;
  forwarderId: string;
  mediaType: MediaType;
  quantity: number;
  discsPerItem: number;
  totalPhysicalDiscs: number;
  exchangeRate: number;
  effectiveWeightKg: number;
  estimatedAutoWeightKg: number;
  isWeightEstimated: boolean;
  billedWeightKg: number;
  consolidationMode: ConsolidationMode;
  sourcePackagesCount: number;
  // Custos diretos e indiretos
  itemsTotalOriginal: number;
  itemsTotalBrl: number;
  internalShippingOriginal: number;
  internalShippingBrl: number;
  forwarderFeeOriginal: number;
  forwarderFeeBrl: number;
  intlShipping: ForwarderShippingEstimate;
  totalIndirectBeforeTaxOriginal: number;
  totalIndirectBeforeTaxBrl: number;
  subtotalBeforeTaxBrl: number;
  // Impostos (Híbrido: MG 92,77% + Histórico Real de DITs)
  taxMgRate: number;
  taxMgBrl: number;
  historicalTax: HistoricalTaxEstimate | null;
  // Totais finais e custo por item
  totalWithMgTaxBrl: number;
  costPerItemBeforeTaxBrl: number;
  costPerItemWithMgTaxBrl: number;
  costPerDiscWithMgTaxBrl: number;
  totalWithHistoricalAvgTaxBrl: number | null;
  totalWithHistoricalMinTaxBrl: number | null;
  totalWithHistoricalMaxTaxBrl: number | null;
  costPerItemWithHistoricalAvgTaxBrl: number | null;
  costPerItemWithHistoricalMinTaxBrl: number | null;
  costPerItemWithHistoricalMaxTaxBrl: number | null;
  // Referência histórica global
  historicalMetrics: HistoricalImportMetrics;
  deltaVsCollectionAvgBrl: number | null;
}

function round2(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}

function round4(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(4));
}

/**
 * Extrai médias globais do histórico total de importações no banco de dados:
 * - Taxa efetiva real paga nas DITs (mínima, média e máxima)
 * - Peso médio por disco físico (g/disco)
 * - Frete interno médio por moeda
 * - Custo final médio por item entregue/cadastrado
 */
export function buildHistoricalImportMetrics(
  shipments: Shipment[],
  cdItems: CDItem[]
): HistoricalImportMetrics {
  const summariesMap = calculateAllShipmentSummaries(shipments, cdItems);
  const summaries = Array.from(summariesMap.values());

  const taxRatesOnItems: number[] = [];
  const taxRatesOnItemsPlusIntl: number[] = [];
  const gramsPerDiscValues: number[] = [];
  const internalShippingBuckets: Partial<Record<CurrencyCode, number[]>> = {};

  let totalItemsCount = 0;
  let totalFinalCostAllItemsBrl = 0;
  let shipmentsWithWeightCount = 0;
  let shipmentsWithIntlShippingCount = 0;

  for (const summary of summaries) {
    const { shipment } = summary;

    if (summary.totalItemsCount > 0) {
      totalItemsCount += summary.totalItemsCount;
      totalFinalCostAllItemsBrl += summary.totalShipmentCostBrl;
    }

    if (summary.weightKg && summary.weightKg > 0) {
      shipmentsWithWeightCount++;
      if (summary.gramsPerDisc && summary.gramsPerDisc > 0) {
        gramsPerDiscValues.push(summary.gramsPerDisc);
      }
    }

    if (Number(shipment.internationalShipping) > 0) {
      shipmentsWithIntlShippingCount++;
    }

    if (summary.totalInternalShippingOriginal > 0) {
      const curr = shipment.currency;
      if (!internalShippingBuckets[curr]) {
        internalShippingBuckets[curr] = [];
      }
      internalShippingBuckets[curr]!.push(summary.totalInternalShippingOriginal);
    }

    const realTaxBrl = Number(shipment.customsTaxBrl) || 0;
    if (realTaxBrl > 0 && !shipment.isTaxEstimated && summary.totalItemsBrl > 0) {
      taxRatesOnItems.push(realTaxBrl / summary.totalItemsBrl);

      const intlBrl =
        (Number(shipment.internationalShipping) || 0) *
        (Number(shipment.exchangeRate) ||
          CURRENCY_META[shipment.currency]?.defaultRate ||
          1);
      const baseWithShipping = summary.totalItemsBrl + intlBrl;
      if (baseWithShipping > 0) {
        taxRatesOnItemsPlusIntl.push(realTaxBrl / baseWithShipping);
      }
    }
  }

  const avgTaxRateOnItems =
    taxRatesOnItems.length > 0
      ? round4(
          taxRatesOnItems.reduce((acc, r) => acc + r, 0) / taxRatesOnItems.length
        )
      : null;

  const minTaxRateOnItems =
    taxRatesOnItems.length > 0 ? round4(Math.min(...taxRatesOnItems)) : null;

  const maxTaxRateOnItems =
    taxRatesOnItems.length > 0 ? round4(Math.max(...taxRatesOnItems)) : null;

  const avgTaxRateOnItemsPlusShipping =
    taxRatesOnItemsPlusIntl.length > 0
      ? round4(
          taxRatesOnItemsPlusIntl.reduce((acc, r) => acc + r, 0) /
            taxRatesOnItemsPlusIntl.length
        )
      : null;

  const avgGramsPerDisc =
    gramsPerDiscValues.length > 0
      ? Math.round(
          gramsPerDiscValues.reduce((acc, g) => acc + g, 0) /
            gramsPerDiscValues.length
        )
      : null;

  const avgInternalShippingByCurrency: Partial<Record<CurrencyCode, number>> = {};
  for (const [curr, values] of Object.entries(internalShippingBuckets) as Array<
    [CurrencyCode, number[]]
  >) {
    if (values.length > 0) {
      avgInternalShippingByCurrency[curr] = round2(
        values.reduce((acc, v) => acc + v, 0) / values.length
      );
    }
  }

  const avgFinalCostPerItemBrl =
    totalItemsCount > 0 ? round2(totalFinalCostAllItemsBrl / totalItemsCount) : null;

  return {
    totalShipmentsCount: shipments.length,
    totalItemsCount,
    taxedShipmentsCount: taxRatesOnItems.length,
    avgTaxRateOnItems,
    minTaxRateOnItems,
    maxTaxRateOnItems,
    avgTaxRateOnItemsPlusShipping,
    avgGramsPerDisc,
    avgInternalShippingByCurrency,
    avgFinalCostPerItemBrl,
    shipmentsWithWeightCount,
    shipmentsWithIntlShippingCount,
  };
}

function getSend2HubTierKey(billedWeightKg: number): 'up_to_1_5' | 'up_to_2_0' | 'over_2_0' {
  if (billedWeightKg <= 1.5) return 'up_to_1_5';
  if (billedWeightKg <= 2.0) return 'up_to_2_0';
  return 'over_2_0';
}

function getTierLabel(
  forwarderId: string,
  currency: CurrencyCode,
  billedWeightKg: number
): string {
  const normalizedId = forwarderId.trim().toLowerCase();
  const formattedWeight = billedWeightKg.toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  if (normalizedId === 'send2hub' && currency === 'GBP') {
    if (billedWeightKg <= 1.5) {
      return 'Faixa 0,1 – 1,5 kg (Send2Hub Tracked)';
    }
    if (billedWeightKg <= 2.0) {
      return 'Faixa 1,6 – 2,0 kg (Send2Hub Tracked)';
    }
    return `Faixa > 2,0 kg (${formattedWeight} kg — Send2Hub)`;
  }

  if (normalizedId === 'forwardvia' && currency === 'GBP') {
    return `Degrau ${formattedWeight} kg (ForwardVia Standard)`;
  }

  if (normalizedId === 'uscloser' && currency === 'USD') {
    return `Degrau ${formattedWeight} kg (UsCloser EUA)`;
  }

  return `Degrau ${formattedWeight} kg (${currency})`;
}

/**
 * Estima o frete internacional respeitando estritamente as faixas de peso de cada redirecionador.
 * Se houver histórico real do MESMO redirecionador na mesma faixa de peso, utiliza a média real
 * daquele redirecionador; caso contrário, aplica a tabela/curva auditada do redirecionador.
 */
export function estimateForwarderIntlShipping(params: {
  weightKg: number;
  currency: CurrencyCode;
  forwarderId: string;
  exchangeRate: number;
  historicalShipments: Shipment[];
  overrideOriginal?: number;
}): ForwarderShippingEstimate {
  const {
    weightKg,
    currency,
    forwarderId,
    exchangeRate,
    historicalShipments,
    overrideOriginal,
  } = params;

  const billedWeightKg = getBilledWeight100gKg(weightKg);
  const normalizedFwdId = forwarderId.trim().toLowerCase();
  const tierLabel = getTierLabel(normalizedFwdId, currency, billedWeightKg);

  if (
    overrideOriginal !== undefined &&
    Number.isFinite(overrideOriginal) &&
    overrideOriginal >= 0
  ) {
    const amountOriginal = round2(overrideOriginal);
    return {
      amountOriginal,
      amountBrl: round2(amountOriginal * exchangeRate),
      billedWeightKg,
      tierLabel: `${tierLabel} • Valor manual`,
      source: 'manual',
      historicalMatchCount: 0,
    };
  }

  // Busca histórico estritamente do MESMO redirecionador e na mesma faixa de peso
  const matchingForwarderHistory = historicalShipments.filter((s) => {
    const shipFwd = (s.forwarderId || '').trim().toLowerCase();
    if (!shipFwd || shipFwd !== normalizedFwdId) return false;
    if (s.currency !== currency) return false;
    if (!(Number(s.internationalShipping) > 0)) return false;
    if (!(Number(s.weightKg) > 0)) return false;

    const shipBilled = getBilledWeight100gKg(Number(s.weightKg));
    if (normalizedFwdId === 'send2hub' && currency === 'GBP') {
      return getSend2HubTierKey(shipBilled) === getSend2HubTierKey(billedWeightKg);
    }
    return Math.abs(shipBilled - billedWeightKg) <= 0.05;
  });

  if (matchingForwarderHistory.length > 0) {
    const avgOriginal = round2(
      matchingForwarderHistory.reduce(
        (acc, s) => acc + Number(s.internationalShipping),
        0
      ) / matchingForwarderHistory.length
    );
    return {
      amountOriginal: avgOriginal,
      amountBrl: round2(avgOriginal * exchangeRate),
      billedWeightKg,
      tierLabel,
      source: 'historico_redirecionador',
      historicalMatchCount: matchingForwarderHistory.length,
    };
  }

  const service: ForwarderService =
    normalizedFwdId === 'send2hub'
      ? 'send2hub'
      : normalizedFwdId === 'forwardvia'
      ? 'forwardvia'
      : 'standard';

  // Passa histórico vazio para garantir que a curva auditada do redirecionador não seja contaminada
  // por pacotes legados sem forwarderId.
  const tableAmountOriginal = round2(
    getEstimatedIntlShippingForWeight(billedWeightKg, currency, [], service)
  );

  return {
    amountOriginal: tableAmountOriginal,
    amountBrl: round2(tableAmountOriginal * exchangeRate),
    billedWeightKg,
    tierLabel,
    source: 'tabela_redirecionador',
    historicalMatchCount: 0,
  };
}

/**
 * Calcula a taxa de serviço/consolidação do redirecionador para o cenário simulado.
 */
export function estimateForwarderFee(params: {
  forwarderId: string;
  currency: CurrencyCode;
  consolidationMode: ConsolidationMode;
  sourcePackagesCount: number;
}): number {
  const { forwarderId, currency, consolidationMode, sourcePackagesCount } = params;
  if (consolidationMode === 'direct') return 0;

  const forwarder = getForwarderById(forwarderId);
  const groupOnlyUnit =
    forwarder?.defaultGroupOnlyFee ??
    CURRENCY_META[currency]?.defaultGroupOnlyFee ??
    0;
  const unpackAndRepackUnit =
    forwarder?.defaultUnpackAndRepackFee ??
    CURRENCY_META[currency]?.defaultUnpackAndRepackFee ??
    0;

  return round2(
    calculateConsolidationFee(
      Math.max(1, Math.round(sourcePackagesCount)),
      consolidationMode,
      groupOnlyUnit,
      unpackAndRepackUnit
    )
  );
}

/**
 * Executa a simulação completa de custo de importação para 1 cenário no eBay.
 */
export function simulateImportCost(
  input: ImportSimulationInput,
  shipments: Shipment[],
  cdItems: CDItem[]
): ImportSimulationResult {
  const historicalMetrics = buildHistoricalImportMetrics(shipments, cdItems);

  const forwarder = getForwarderById(input.forwarderId);
  const currency = input.currency;
  const quantity = Math.max(1, Math.round(Number(input.quantity) || 1));
  const discsPerItem = Math.max(1, Math.round(Number(input.discsPerItem) || 1));
  const totalPhysicalDiscs = quantity * discsPerItem;

  const exchangeRate =
    input.exchangeRate && Number(input.exchangeRate) > 0
      ? Number(input.exchangeRate)
      : CURRENCY_META[currency]?.defaultRate || 1;

  // Autoestimativa de peso quando não informado manualmente
  const perItemGrams = getEstimatedItemWeightGrams(
    { mediaType: input.mediaType, discCount: discsPerItem },
    DEFAULT_ESTIMATED_GRAMS_PER_DISC
  );
  const estimatedAutoWeightKg = round2(Math.max(0.1, (perItemGrams * quantity) / 1000));

  const hasManualWeight =
    input.weightKg !== undefined &&
    Number.isFinite(Number(input.weightKg)) &&
    Number(input.weightKg) > 0;
  const effectiveWeightKg = hasManualWeight
    ? round2(Number(input.weightKg))
    : estimatedAutoWeightKg;
  const isWeightEstimated = !hasManualWeight;

  const itemsTotalOriginal = round2(Math.max(0, Number(input.itemsTotalOriginal) || 0));
  const itemsTotalBrl = round2(itemsTotalOriginal * exchangeRate);

  const internalShippingOriginal = round2(
    Math.max(0, Number(input.internalShippingOriginal) || 0)
  );
  const internalShippingBrl = round2(internalShippingOriginal * exchangeRate);

  const sourcePackagesCount =
    input.consolidationMode === 'direct'
      ? 1
      : Math.max(1, Math.round(Number(input.sourcePackagesCount) || 1));

  const forwarderFeeOriginal = estimateForwarderFee({
    forwarderId: input.forwarderId,
    currency,
    consolidationMode: input.consolidationMode,
    sourcePackagesCount,
  });
  const forwarderFeeBrl = round2(forwarderFeeOriginal * exchangeRate);

  const intlShipping = estimateForwarderIntlShipping({
    weightKg: effectiveWeightKg,
    currency,
    forwarderId: input.forwarderId,
    exchangeRate,
    historicalShipments: shipments,
    overrideOriginal: input.intlShippingOverrideOriginal,
  });

  const totalIndirectBeforeTaxOriginal = round2(
    internalShippingOriginal + forwarderFeeOriginal + intlShipping.amountOriginal
  );
  const totalIndirectBeforeTaxBrl = round2(
    internalShippingBrl + forwarderFeeBrl + intlShipping.amountBrl
  );
  const subtotalBeforeTaxBrl = round2(itemsTotalBrl + totalIndirectBeforeTaxBrl);

  // Imposto Padrão MG (92,77% sobre o valor dos produtos em BRL)
  const taxMgRate = MG_TAX_FACTOR;
  const taxMgBrl = round2(itemsTotalBrl * taxMgRate);

  // Imposto Histórico Real baseado nas DITs do banco de dados
  let historicalTax: HistoricalTaxEstimate | null = null;
  if (
    historicalMetrics.taxedShipmentsCount > 0 &&
    historicalMetrics.avgTaxRateOnItems !== null &&
    historicalMetrics.minTaxRateOnItems !== null &&
    historicalMetrics.maxTaxRateOnItems !== null
  ) {
    historicalTax = {
      sampleCount: historicalMetrics.taxedShipmentsCount,
      avgRateOnItems: historicalMetrics.avgTaxRateOnItems,
      minRateOnItems: historicalMetrics.minTaxRateOnItems,
      maxRateOnItems: historicalMetrics.maxTaxRateOnItems,
      avgBrl: round2(itemsTotalBrl * historicalMetrics.avgTaxRateOnItems),
      minBrl: round2(itemsTotalBrl * historicalMetrics.minTaxRateOnItems),
      maxBrl: round2(itemsTotalBrl * historicalMetrics.maxTaxRateOnItems),
    };
  }

  const totalWithMgTaxBrl = round2(subtotalBeforeTaxBrl + taxMgBrl);
  const costPerItemBeforeTaxBrl = round2(subtotalBeforeTaxBrl / quantity);
  const costPerItemWithMgTaxBrl = round2(totalWithMgTaxBrl / quantity);
  const costPerDiscWithMgTaxBrl = round2(totalWithMgTaxBrl / totalPhysicalDiscs);

  const totalWithHistoricalAvgTaxBrl = historicalTax
    ? round2(subtotalBeforeTaxBrl + historicalTax.avgBrl)
    : null;
  const totalWithHistoricalMinTaxBrl = historicalTax
    ? round2(subtotalBeforeTaxBrl + historicalTax.minBrl)
    : null;
  const totalWithHistoricalMaxTaxBrl = historicalTax
    ? round2(subtotalBeforeTaxBrl + historicalTax.maxBrl)
    : null;

  const costPerItemWithHistoricalAvgTaxBrl =
    totalWithHistoricalAvgTaxBrl !== null
      ? round2(totalWithHistoricalAvgTaxBrl / quantity)
      : null;
  const costPerItemWithHistoricalMinTaxBrl =
    totalWithHistoricalMinTaxBrl !== null
      ? round2(totalWithHistoricalMinTaxBrl / quantity)
      : null;
  const costPerItemWithHistoricalMaxTaxBrl =
    totalWithHistoricalMaxTaxBrl !== null
      ? round2(totalWithHistoricalMaxTaxBrl / quantity)
      : null;

  const deltaVsCollectionAvgBrl =
    historicalMetrics.avgFinalCostPerItemBrl !== null
      ? round2(costPerItemWithMgTaxBrl - historicalMetrics.avgFinalCostPerItemBrl)
      : null;

  return {
    currency,
    forwarder,
    forwarderId: input.forwarderId,
    mediaType: input.mediaType,
    quantity,
    discsPerItem,
    totalPhysicalDiscs,
    exchangeRate,
    effectiveWeightKg,
    estimatedAutoWeightKg,
    isWeightEstimated,
    billedWeightKg: intlShipping.billedWeightKg,
    consolidationMode: input.consolidationMode,
    sourcePackagesCount,
    itemsTotalOriginal,
    itemsTotalBrl,
    internalShippingOriginal,
    internalShippingBrl,
    forwarderFeeOriginal,
    forwarderFeeBrl,
    intlShipping,
    totalIndirectBeforeTaxOriginal,
    totalIndirectBeforeTaxBrl,
    subtotalBeforeTaxBrl,
    taxMgRate,
    taxMgBrl,
    historicalTax,
    totalWithMgTaxBrl,
    costPerItemBeforeTaxBrl,
    costPerItemWithMgTaxBrl,
    costPerDiscWithMgTaxBrl,
    totalWithHistoricalAvgTaxBrl,
    totalWithHistoricalMinTaxBrl,
    totalWithHistoricalMaxTaxBrl,
    costPerItemWithHistoricalAvgTaxBrl,
    costPerItemWithHistoricalMinTaxBrl,
    costPerItemWithHistoricalMaxTaxBrl,
    historicalMetrics,
    deltaVsCollectionAvgBrl,
  };
}
