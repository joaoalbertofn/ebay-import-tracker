import { describe, expect, it } from 'vitest';
import { CDItem, Shipment } from '@/types/tracker';
import {
  buildHistoricalImportMetrics,
  estimateForwarderFee,
  estimateForwarderIntlShipping,
  simulateImportCost,
} from '@/lib/domain/importSimulator';

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return {
    id: 'ship-1',
    name: '[Lote] Teste',
    shippingDate: '2026-10-01',
    status: 'entregue',
    currency: 'GBP',
    exchangeRate: 7.0,
    internalShipping: 2,
    forwarderFee: 0,
    internationalShipping: 29.6,
    customsTaxBrl: 100,
    isTaxEstimated: false,
    weightKg: 0.5,
    createdAt: '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeItem(overrides: Partial<CDItem> = {}): CDItem {
  return {
    id: 'item-1',
    shipmentId: 'ship-1',
    mediaType: 'cd',
    currency: 'GBP',
    artist: 'Linkin Park',
    albumTitle: 'Hybrid Theory',
    discCount: 1,
    isBundle: false,
    unitOriginalValue: 5,
    createdAt: '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('importSimulator', () => {
  it('simula 4 CDs no Reino Unido via Send2Hub usando faixa <= 1.5kg (£25.71) e taxa zero', () => {
    const shipments: Shipment[] = [
      makeShipment({
        id: 's1',
        forwarderId: undefined, // pacote legado sem forwarderId não deve contaminar frete do Send2Hub
        currency: 'GBP',
        exchangeRate: 7.0,
        weightKg: 0.5,
        internationalShipping: 29.6,
        customsTaxBrl: 140, // 140 / (2 * 5 * 7 = 70) = 2.0 (200%)
        isTaxEstimated: false,
      }),
      makeShipment({
        id: 's2',
        forwarderId: undefined,
        currency: 'GBP',
        exchangeRate: 7.0,
        weightKg: 1.0,
        internationalShipping: 37.0,
        customsTaxBrl: 140, // 140 / (4 * 5 * 7 = 140) = 1.0 (100%)
        isTaxEstimated: false,
      }),
    ];

    const cdItems: CDItem[] = [
      makeItem({ id: 'c1', shipmentId: 's1', unitOriginalValue: 5 }),
      makeItem({ id: 'c2', shipmentId: 's1', unitOriginalValue: 5 }),
      makeItem({ id: 'c3', shipmentId: 's2', unitOriginalValue: 5 }),
      makeItem({ id: 'c4', shipmentId: 's2', unitOriginalValue: 5 }),
      makeItem({ id: 'c5', shipmentId: 's2', unitOriginalValue: 5 }),
      makeItem({ id: 'c6', shipmentId: 's2', unitOriginalValue: 5 }),
    ];

    const result = simulateImportCost(
      {
        currency: 'GBP',
        forwarderId: 'send2hub',
        mediaType: 'cd',
        quantity: 4,
        itemsTotalOriginal: 20, // £20 por 4 CDs
        weightKg: 0.5,
        internalShippingOriginal: 3,
        consolidationMode: 'unpack_and_repack',
        sourcePackagesCount: 2,
        exchangeRate: 7.0,
      },
      shipments,
      cdItems
    );

    // Send2Hub: consolidação grátis (£0) e faixa até 1.5 kg = £25.71
    expect(result.forwarderFeeOriginal).toBe(0);
    expect(result.intlShipping.amountOriginal).toBe(25.71);
    expect(result.intlShipping.source).toBe('tabela_redirecionador');
    expect(result.billedWeightKg).toBe(0.5);

    // Subtotal sem imposto: (20 + 3 + 0 + 25.71) * 7 = 340.97
    expect(result.subtotalBeforeTaxBrl).toBe(340.97);

    // Imposto MG (92.77% sobre 140 BRL) = 129.88
    expect(result.taxMgBrl).toBe(129.88);
    expect(result.totalWithMgTaxBrl).toBe(470.85);
    expect(result.costPerItemWithMgTaxBrl).toBe(117.71);

    // Imposto Histórico Real: média de [2.0, 1.0] = 1.5 (150% sobre 140 = 210 BRL)
    expect(result.historicalTax).not.toBeNull();
    expect(result.historicalTax?.sampleCount).toBe(2);
    expect(result.historicalTax?.avgRateOnItems).toBe(1.5);
    expect(result.historicalTax?.avgBrl).toBe(210);
    expect(result.historicalTax?.minBrl).toBe(140);
    expect(result.historicalTax?.maxBrl).toBe(280);
    expect(result.totalWithHistoricalAvgTaxBrl).toBe(550.97);
  });

  it('aplica faixas de peso diferentes para Send2Hub, ForwardVia e UsCloser', () => {
    const send2hubLight = estimateForwarderIntlShipping({
      weightKg: 1.0,
      currency: 'GBP',
      forwarderId: 'send2hub',
      exchangeRate: 7.0,
      historicalShipments: [],
    });
    const send2hubHeavy = estimateForwarderIntlShipping({
      weightKg: 1.8,
      currency: 'GBP',
      forwarderId: 'send2hub',
      exchangeRate: 7.0,
      historicalShipments: [],
    });
    const forwardvia1kg = estimateForwarderIntlShipping({
      weightKg: 1.0,
      currency: 'GBP',
      forwarderId: 'forwardvia',
      exchangeRate: 7.0,
      historicalShipments: [],
    });
    const uscloser1kg = estimateForwarderIntlShipping({
      weightKg: 1.0,
      currency: 'USD',
      forwarderId: 'uscloser',
      exchangeRate: 5.5,
      historicalShipments: [],
    });

    expect(send2hubLight.amountOriginal).toBe(25.71);
    expect(send2hubHeavy.amountOriginal).toBe(28.18);
    expect(forwardvia1kg.amountOriginal).toBe(36.95);
    expect(uscloser1kg.amountOriginal).toBe(44.0);
  });

  it('usa histórico real do próprio redirecionador quando há envios na mesma faixa', () => {
    const history = [
      makeShipment({
        id: 's-send2hub-1',
        forwarderId: 'send2hub',
        currency: 'GBP',
        weightKg: 1.2,
        internationalShipping: 24.5,
      }),
    ];

    const estimate = estimateForwarderIntlShipping({
      weightKg: 0.8, // mesma faixa <= 1.5 kg do Send2Hub
      currency: 'GBP',
      forwarderId: 'send2hub',
      exchangeRate: 7.0,
      historicalShipments: history,
    });

    expect(estimate.source).toBe('historico_redirecionador');
    expect(estimate.historicalMatchCount).toBe(1);
    expect(estimate.amountOriginal).toBe(24.5);
  });

  it('autoestima peso corretamente para CDs e Vinis (incluindo LP duplo)', () => {
    const cdSim = simulateImportCost(
      {
        currency: 'GBP',
        forwarderId: 'send2hub',
        mediaType: 'cd',
        quantity: 4,
        itemsTotalOriginal: 20,
        consolidationMode: 'direct',
        exchangeRate: 7.0,
      },
      [],
      []
    );
    expect(cdSim.isWeightEstimated).toBe(true);
    expect(cdSim.effectiveWeightKg).toBe(0.52); // 4 * 130g
    expect(cdSim.billedWeightKg).toBe(0.6);

    const vinylSim = simulateImportCost(
      {
        currency: 'USD',
        forwarderId: 'uscloser',
        mediaType: 'vinyl',
        quantity: 3,
        discsPerItem: 2, // 300g + 200g = 500g cada -> 1.5 kg
        itemsTotalOriginal: 75,
        consolidationMode: 'direct',
        exchangeRate: 5.5,
      },
      [],
      []
    );
    expect(vinylSim.isWeightEstimated).toBe(true);
    expect(vinylSim.effectiveWeightKg).toBe(1.5);
    expect(vinylSim.totalPhysicalDiscs).toBe(6);
  });

  it('calcula taxa do redirecionador corretamente por modo de consolidação', () => {
    expect(
      estimateForwarderFee({
        forwarderId: 'forwardvia',
        currency: 'GBP',
        consolidationMode: 'direct',
        sourcePackagesCount: 3,
      })
    ).toBe(0);

    expect(
      estimateForwarderFee({
        forwarderId: 'forwardvia',
        currency: 'GBP',
        consolidationMode: 'group_only',
        sourcePackagesCount: 3,
      })
    ).toBe(7.44);

    expect(
      estimateForwarderFee({
        forwarderId: 'forwardvia',
        currency: 'GBP',
        consolidationMode: 'unpack_and_repack',
        sourcePackagesCount: 3,
      })
    ).toBe(10.8);

    expect(
      estimateForwarderFee({
        forwarderId: 'send2hub',
        currency: 'GBP',
        consolidationMode: 'unpack_and_repack',
        sourcePackagesCount: 4,
      })
    ).toBe(0);
  });

  it('lida graciosamente com banco vazio sem DITs registradas', () => {
    const metrics = buildHistoricalImportMetrics([], []);
    expect(metrics.totalShipmentsCount).toBe(0);
    expect(metrics.taxedShipmentsCount).toBe(0);
    expect(metrics.avgTaxRateOnItems).toBeNull();

    const sim = simulateImportCost(
      {
        currency: 'GBP',
        forwarderId: 'send2hub',
        mediaType: 'cd',
        quantity: 2,
        itemsTotalOriginal: 12,
        consolidationMode: 'direct',
        exchangeRate: 7.0,
      },
      [],
      []
    );
    expect(sim.historicalTax).toBeNull();
    expect(sim.totalWithHistoricalAvgTaxBrl).toBeNull();
    expect(sim.deltaVsCollectionAvgBrl).toBeNull();
    expect(sim.totalWithMgTaxBrl).toBeGreaterThan(0);
  });
});
