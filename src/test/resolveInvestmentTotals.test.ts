import { describe, it, expect } from "vitest";
import { resolveInvestmentTotals } from "@/data/investments";

describe("resolveInvestmentTotals", () => {
  it("deve somar todas as posições em BRL para uma conta detalhada ou conectada com USDT", () => {
    const inv = {
      mode: "DETAILED" as const,
      value: 0,
      positions: [
        {
          symbol: "USDT",
          quantity: 1542.91,
          averagePrice: 1.0,
          currentPrice: 1.0,
          appliedAmount: 1542.72,
          currentValue: 1542.72,
          currentValueBRL: 7917.57,
          appliedAmountBRL: 7917.57,
          currency: "USD",
          fxRate: 5.1322,
        },
        {
          symbol: "TSLA",
          quantity: 14.0829,
          averagePrice: 319.69,
          currentPrice: 380.12,
          appliedAmount: 4502.18,
          currentValue: 5353.19,
          currentValueBRL: 27473.65,
          appliedAmountBRL: 23106.09,
          currency: "USD",
          fxRate: 5.1322,
        },
      ],
    };

    const totals = resolveInvestmentTotals(inv);

    expect(totals.valueBRL).toBeCloseTo(7917.57 + 27473.65, 2);
    expect(totals.appliedBRL).toBeCloseTo(7917.57 + 23106.09, 2);
    expect(totals.value).toBeCloseTo(1542.72 + 5353.19, 2);
  });

  it("deve preservar appliedBRL no modo CONNECTED sem somar swaps internos das posições", () => {
    const inv = {
      mode: "CONNECTED" as const,
      currency: "USD",
      value: 0,
      appliedBRL: 31014.57,
      positions: [
        {
          symbol: "BTC",
          quantity: 0.08524617,
          averagePrice: 44645.76,
          currentPrice: 89000,
          appliedAmount: 3805.88,
          currentValue: 7586.91,
          currentValueBRL: 41682.48,
          appliedAmountBRL: 20909.5,
          currency: "USD",
          fxRate: 5.494,
        },
        {
          symbol: "ETH",
          quantity: 2.0417562,
          averagePrice: 1971.9,
          currentPrice: 3100,
          appliedAmount: 4026.14,
          currentValue: 6329.44,
          currentValueBRL: 34773.94,
          appliedAmountBRL: 22119.61,
          currency: "USD",
          fxRate: 5.494,
        },
      ],
    };

    const totals = resolveInvestmentTotals(inv, undefined, { USD: 5.494 });

    expect(totals.valueBRL).toBeCloseTo(41682.48 + 34773.94, 2);
    expect(totals.appliedBRL).toBeCloseTo(31014.57, 2);
    expect(totals.applied).toBeCloseTo(31014.57 / 5.494, 2);
  });
});
