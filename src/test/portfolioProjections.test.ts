import { describe, expect, it } from "vitest";
import type { MonthlySnapshot, Investment, Position } from "@/data/investments";
import { calculateVariablePeakProjection, getPeakProjectionSymbols } from "@/utils/portfolioProjections";

const position = (symbol: string, value: number, price: number): Position => ({
  symbol, currentValue: value, currentValueBRL: value, currentPrice: price,
  currency: "BRL", quantity: value / price, averagePrice: price, appliedAmount: value,
});
const investment = (name: string, positions: Position[] = [], value = 1000): Investment => ({
  name, value, percentage: 0, incomeType: "variable", positions,
});
const snapshot = (investments: Investment[], total = 100000): MonthlySnapshot => ({
  month: "2026-12", label: "Dez/2026", total, investments,
});

describe("projeção da carteira no topo", () => {
  it("usa o maior fechamento ABTC11 de R$ 130,18, não R$ 136,79", () => {
    const result = calculateVariablePeakProjection([snapshot([investment("ABTC11", [position("ABTC11.SA", 23885, 85)])])], {
      ABTC11: { currentPrice: 85, peakPrice: 136.79 },
    });
    // R$ 23.885 ÷ R$ 85 = 281 cotas; 281 × R$ 130,18 = R$ 36.580,58.
    expect(result.assetDetails[0].peak).toBeCloseTo(36580.58);
    expect(result.totalVariablePeakGap).toBeCloseTo(12695.58);
    expect(result.projectedTotalAtPeak).toBeCloseTo(112695.58);
  });

  it("usa a cotação atual em vez do preço antigo fixo", () => {
    const result = calculateVariablePeakProjection([snapshot([investment("Avenue", [position("IONQ", 1000, 10.5)])])], {
      IONQ: { currentPrice: 70, peakPrice: 84.64 },
    });
    expect(result.totalVariablePeakGap).toBeCloseTo(209.142857142857);
  });

  it("não considera Pedro mesmo que tenha posições detalhadas", () => {
    const data = snapshot([investment("Cripto - Pedro", [position("BTC", 17500, 64000)]), investment("Ações", [position("TSLA", 1000, 250)])]);
    const result = calculateVariablePeakProjection([data], { BTC: { currentPrice: 64000, peakPrice: 126198.07 }, TSLA: { currentPrice: 250, peakPrice: 500 } });
    expect(getPeakProjectionSymbols(data)).toEqual(["TSLA"]);
    expect(result.assetDetails.map(asset => asset.name)).toEqual(["TSLA"]);
    expect(result.projectedTotalAtPeak).toBe(101000);
  });

  it("não confunde maiores aportes históricos com topo de preço", () => {
    const old = snapshot([investment("Ações", [position("TSLA", 50000, 100)])]);
    const latest = snapshot([investment("Ações", [position("TSLA", 1000, 100)])]);
    const result = calculateVariablePeakProjection([old, latest], { TSLA: { currentPrice: 100, peakPrice: 200 } });
    expect(result.totalVariablePeakGap).toBe(1000);
  });

  it("não inventa posições nem usa BTC para contas sem detalhamento", () => {
    const result = calculateVariablePeakProjection([snapshot([investment("Cripto - Pedro"), investment("Binance"), investment("Avenue - Dólar")])]);
    expect(result.assetDetails).toEqual([]);
    expect(result.totalVariablePeakGap).toBe(0);
  });

  it("preserva BRL e marca como parcial quando não há cotação válida", () => {
    const p = { ...position("TSLA", 1000, 100), currency: "USD", currentValue: 200, fxRate: 5 };
    const result = calculateVariablePeakProjection([snapshot([investment("Ações", [p])])], { TSLA: { currentPrice: 0, peakPrice: 200 } });
    expect(result.assetDetails[0]).toMatchObject({ current: 1000, peak: 1000, gap: 0, quoteAvailable: false });
  });

  it("usa o preço salvo do ABTC11 apenas se a consulta estiver indisponível", () => {
    const result = calculateVariablePeakProjection([snapshot([investment("ABTC11", [position("ABTC11.SA", 850, 85)])])]);
    expect(result.assetDetails[0].peak).toBeCloseTo(1301.8);
  });
});