import { describe, it, expect } from "vitest";
import { InvestmentNormalizationService } from "../services/InvestmentNormalizationService";

describe("InvestmentNormalizationService", () => {
  it("normalizes Avenue - Dólar correctly using canonical rules", () => {
    const rawSnapshot = { id: "snap-1", month: "2026-03", label: "Mar 2026", total: 100000 };
    const rawInvestments = [
      { id: "inv-avenue", name: "Avenue - Dólar", value: 61833.82, mode: "CONSOLIDATED", currency: "BRL" }
    ];
    const positionsByInvestment = new Map();
    const fxRates = { USD: 5.1322 };

    const snapshot = InvestmentNormalizationService.normalizeSnapshot(
      rawSnapshot,
      rawInvestments,
      positionsByInvestment,
      fxRates
    );

    const avenue = snapshot.investments.find((i) => i.name === "Avenue - Dólar");
    expect(avenue).toBeDefined();
    expect(avenue?.mode).toBe("DETAILED");
    expect(avenue?.currency).toBe("USD");
    expect(avenue?.value).toBeCloseTo(12280.27, 2);
    expect(avenue?.valueBRL).toBeCloseTo(63024.90, 1);
    expect(avenue?.positions?.length).toBe(8);

    const usdt = avenue?.positions?.find((p) => p.symbol === "USDT");
    expect(usdt?.quantity).toBe(1936.56);
  });

  it("preserves explicit appliedBRL in CONNECTED mode even when live positions exist", () => {
    const rawSnapshot = { id: "snap-dec", month: "2026-12", label: "Dez 2026", total: 100000 };
    const rawInvestments = [
      {
        id: "inv-bin",
        name: "Binance",
        value: 55000,
        applied: 31014.57,
        applied_amount_brl: 31014.57,
        mode: "CONNECTED",
        currency: "BRL",
        connection_id: "conn-bin",
      },
    ];
    const positionsByInvestment = new Map([
      [
        "inv-bin",
        [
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
      ],
    ]);

    const snapshot = InvestmentNormalizationService.normalizeSnapshot(
      rawSnapshot,
      rawInvestments,
      positionsByInvestment,
      { USD: 5.494 },
      true
    );

    const binance = snapshot.investments.find((i) => i.name === "Binance");
    expect(binance?.mode).toBe("CONNECTED");
    expect(binance?.appliedBRL).toBeCloseTo(31014.57, 2);
    expect(binance?.valueBRL).toBeCloseTo(41682.48 + 34773.94, 2);
  });

  it("preserves user-edited Avenue positions in active month instead of resetting to canonical baseline", () => {
    const rawSnapshot = { id: "snap-dec", month: "2026-12", label: "Dez 2026", total: 100000 };
    const rawInvestments = [
      {
        id: "inv-avenue",
        name: "Avenue - Dólar",
        value: 50000,
        applied: 40000,
        mode: "DETAILED",
        currency: "BRL",
      },
    ];
    const positionsByInvestment = new Map([
      [
        "inv-avenue",
        [
          {
            symbol: "TSLA",
            name: "Tesla Inc",
            quantity: 20,
            averagePrice: 300,
            currentPrice: 400,
            appliedAmount: 6000,
            currentValue: 8000,
            currentValueBRL: 44000,
            appliedAmountBRL: 33000,
            currency: "USD",
            fxRate: 5.5,
          },
        ],
      ],
    ]);

    const snapshot = InvestmentNormalizationService.normalizeSnapshot(
      rawSnapshot,
      rawInvestments,
      positionsByInvestment,
      { USD: 5.5 },
      true
    );

    const avenue = snapshot.investments.find((i) => i.name === "Avenue - Dólar");
    expect(avenue?.mode).toBe("DETAILED");
    expect(avenue?.positions).toHaveLength(1);
    expect(avenue?.positions?.[0]?.quantity).toBe(20);
    expect(avenue?.valueBRL).toBeCloseTo(44000, 2);
    expect(avenue?.appliedBRL).toBeCloseTo(33000, 2);
  });

  it("preserves Avenue CONSOLIDATED manual values when user switches mode from DETAILED to CONSOLIDATED", () => {
    const rawSnapshot = { id: "snap-dec", month: "2026-12", label: "Dez 2026", total: 100000 };
    const rawInvestments = [
      {
        id: "inv-avenue",
        name: "Avenue - Dólar",
        value: 70000,
        applied: 50000,
        mode: "CONSOLIDATED",
        currency: "BRL",
      },
    ];

    const snapshot = InvestmentNormalizationService.normalizeSnapshot(
      rawSnapshot,
      rawInvestments,
      new Map(),
      { USD: 5.5 },
      true
    );

    const avenue = snapshot.investments.find((i) => i.name === "Avenue - Dólar");
    expect(avenue?.mode).toBe("CONSOLIDATED");
    expect(avenue?.positions).toBeUndefined();
    expect(avenue?.valueBRL).toBeCloseTo(70000, 2);
    expect(avenue?.appliedBRL).toBeCloseTo(50000, 2);
  });
});
