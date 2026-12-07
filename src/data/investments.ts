export type IncomeType = 'fixed' | 'variable';
export type Region = 'brazil' | 'exterior';
export type ValueMode = 'MANUAL' | 'HYBRID' | 'AUTO';
export type InvestmentMode = 'CONSOLIDATED' | 'DETAILED' | 'CONNECTED';

export function inferIncomeType(name?: string, explicitType?: string, currency?: string): IncomeType {
  const n = (name || "").toLowerCase();
  const c = (currency || "").toUpperCase();

  // 1. Guaranteed Variable Income criteria (crypto, stocks, foreign currency)
  if (
    c === "USD" ||
    n.includes("ações") || n.includes("acoes") || n.includes("fii") ||
    n.includes("bitcoin") || n.includes("btc") || n.includes("cripto") ||
    n.includes("crypto") || n.includes("bybit") || n.includes("binance") ||
    n.includes("coinbase") || n.includes("dólar") || n.includes("dolar") ||
    n.includes("avenue") || n.includes("robo") || n.includes("stocks") ||
    n.includes("etf") || n.includes("mercado bitcoin")
  ) {
    return "variable";
  }

  // 2. Guaranteed Fixed Income criteria
  if (
    n.includes("prev") || n.includes("reserva") || n.includes("renda fixa") ||
    n.includes("allu") || n.includes("consórcio") || n.includes("consorcio") ||
    n.includes("sofisa") || n.includes("ajx") || n.includes("ipca") ||
    n.includes("cdi") || n.includes("selic") || n.includes("tesouro") ||
    n.includes("lci") || n.includes("lca") || n.includes("cdb") ||
    n.includes("nubank")
  ) {
    return "fixed";
  }

  if (explicitType === "fixed" || explicitType === "variable") {
    return explicitType;
  }
  return "fixed";
}

export function inferRegion(name?: string, explicitRegion?: string, currency?: string): Region {
  const n = (name || "").toLowerCase();
  const c = (currency || "").toUpperCase();

  // 1. Guaranteed Exterior criteria (US stocks, crypto exchanges, foreign accounts)
  if (
    c === "USD" ||
    n.includes("dólar") || n.includes("dolar") || n.includes("avenue") ||
    n.includes("bitcoin") || n.includes("btc") || n.includes("cripto") ||
    n.includes("crypto") || n.includes("bybit") || n.includes("binance") ||
    n.includes("coinbase") || n.includes("exterior") || n.includes("offshore") ||
    n.includes("stocks") || n.includes("mercado bitcoin")
  ) {
    return "exterior";
  }

  if (explicitRegion === "brazil" || explicitRegion === "exterior") {
    return explicitRegion;
  }
  return "brazil";
}

export interface LinkedAsset {
  provider: string;
  symbol: string;
}

export interface Position {
  id?: string;
  symbol: string;
  /** Legacy alias for `symbol` used by import/export utilities. */
  ticker?: string;
  name?: string;
  quantity: number;
  averagePrice: number;
  currentPrice: number;
  appliedAmount: number;
  currentValue: number;
  currency: string;
  /** Pre-computed BRL values (single source of truth for aggregation). */
  currentValueBRL?: number;
  appliedAmountBRL?: number;
  /** Units of BRL per 1 unit of position currency at time of save. */
  fxRate?: number;
  fxRateAt?: string;
  provider?: string;
  lastPriceAt?: string;
  purchaseDate?: string;
}

export interface Investment {
  id?: string;
  name: string;
  /** Native-currency value (legacy / CONSOLIDATED). */
  value: number;
  /** BRL-normalized value used for portfolio aggregation. */
  valueBRL?: number;
  appliedBRL?: number;
  /** Legacy alias for `applied` used by import/export utilities. */
  appliedAmount?: number;
  percentage: number;
  applied?: number;
  /** Currency of the CONSOLIDATED `value` / `applied` fields (default BRL). */
  currency?: string;
  totalReturn?: number;
  yearStarted?: string;
  annualReturn?: number;
  incomeType?: IncomeType;
  region?: Region;

  // Projection / Reference
  annualRate?: number;
  rateType?: string;
  rateSource?: string;
  updatedAt?: string;

  // Realized Performance
  period?: string;
  realizedIncome?: number;
  realizedReturn?: number;
  realizedReturnPercent?: number;

  // Benchmark
  benchmark?: string;
  benchmarkReturn?: number;
  benchmarkReturnPercent?: number;

  flags?: {
    includeInVariablePositions?: boolean;
  };
  // Three-mode architecture
  mode?: InvestmentMode;
  institution?: string;
  connectionId?: string;
  positions?: Position[];
  // Legacy dynamic valuation (kept for backward compatibility)
  valueMode?: ValueMode;
  linkedAsset?: LinkedAsset;
  quantity?: number;
  averagePrice?: number;
  currentPrice?: number;
  investedAmount?: number;
  lastPriceAt?: string;
}

export interface MonthlySnapshot {
  id?: string;
  month: string;
  label: string;

  total: number;
  investments: Investment[];
  change?: { value: number; percentage: number };
  fixedIncome?: number;
  variableIncome?: number;
  brazil?: number;
  exterior?: number;
  growth2025?: number;
  createdAt?: string;
  updatedAt?: string;
  portfolioRealizedIncome?: number;
  portfolioProjectedIncome?: number;
  benchmarkRealizedReturn?: number;
  excessReturnVsBenchmark?: number;
  /** Reference benchmark rates for the month (optional). */
  cdiRate?: number;
  ipcaRate?: number;
}

/** Internal FX helper (avoid importing the hook to keep this file framework-agnostic). */
function rateFor(currency: string | undefined, rates?: Record<string, number>): number {
  if (!currency || currency === "BRL") return 1;
  const r = rates?.[currency.toUpperCase()];
  if (Number.isFinite(r) && (r as number) > 0) return r as number;
  return currency.toUpperCase() === "USD" ? 5.494 : 1;
}

/**
 * Resolve totals in BRL based on the investment mode.
 * - CONSOLIDATED: stored values, converted from `currency` to BRL when needed
 * - DETAILED: sum of positions, each normalized to BRL
 * - CONNECTED: sum of imported assets normalized to BRL
 *
 * ALWAYS returns BOTH native (`value`) and BRL (`valueBRL`) totals.
 * Portfolio aggregation MUST use `valueBRL`.
 */
export function resolveInvestmentTotals(
  inv: Pick<Investment, 'mode' | 'value' | 'applied' | 'positions' | 'currency'> & { valueBRL?: number; appliedBRL?: number },
  connectionAssets?: { appliedAmount?: number; currentValue: number; currency?: string }[],
  fxRates?: Record<string, number>,
): { value: number; applied?: number; valueBRL: number; appliedBRL?: number } {
  const mode = inv.mode || 'CONSOLIDATED';

  if (inv.positions && inv.positions.length > 0) {
    let valueBRL = 0;
    let appliedBRL = 0;
    let valueNative = 0;
    let appliedNative = 0;
    for (const p of inv.positions) {
      const cv = Number(p.currentValue) || 0;
      const ap = Number(p.appliedAmount) || 0;
      valueNative += cv;
      appliedNative += ap;
      const rate = p.fxRate ?? rateFor(p.currency, fxRates);
      const cvBRL = cv * rate;
      const apBRL = ap * rate;
      valueBRL += cvBRL;
      appliedBRL += apBRL;
      // eslint-disable-next-line no-console
      console.debug("[audit/position]", {
        symbol: p.symbol,
        currency: p.currency,
        currentValue: cv,
        fxRate: rate,
        currentValueBRL: cvBRL,
      });
    }
    if (mode === 'CONNECTED' && inv.appliedBRL != null && Number(inv.appliedBRL) > 0) {
      const explicitBRL = Number(inv.appliedBRL);
      const isInvForeign = inv.currency && inv.currency.toUpperCase() !== "BRL";
      const invRate = isInvForeign ? rateFor(inv.currency, fxRates) : 1;
      const explicitNative = isInvForeign && invRate > 0 ? Number((explicitBRL / invRate).toFixed(2)) : explicitBRL;
      return { value: valueNative, applied: explicitNative, valueBRL, appliedBRL: explicitBRL };
    }
    return { value: valueNative, applied: appliedNative, valueBRL, appliedBRL };
  }

  if (mode === 'CONNECTED' && connectionAssets && connectionAssets.length > 0) {
    let valueBRL = 0;
    let appliedFromConnBRL = 0;
    for (const a of connectionAssets) {
      const cv = Number(a.currentValue) || 0;
      const ap = Number(a.appliedAmount) || 0;
      const isAssetForeign = a.currency && a.currency.toUpperCase() !== "BRL";
      const rate = isAssetForeign ? rateFor(a.currency, fxRates) : 1;
      valueBRL += isAssetForeign ? cv * rate : cv;
      appliedFromConnBRL += isAssetForeign ? ap * rate : ap;
    }
    const isInvForeign = inv.currency && inv.currency.toUpperCase() !== "BRL";
    const invRate = isInvForeign ? rateFor(inv.currency, fxRates) : 1;
    const explicitAppliedBRL = inv.appliedBRL != null
      ? Number(inv.appliedBRL)
      : (inv.applied != null && Number(inv.applied) > 0
          ? (isInvForeign ? Number(inv.applied) * invRate : Number(inv.applied))
          : 0);
    const effectiveAppliedBRL = appliedFromConnBRL > 0 ? appliedFromConnBRL : explicitAppliedBRL;

    const valueNative = isInvForeign && invRate > 0 ? Number((valueBRL / invRate).toFixed(2)) : Number(valueBRL.toFixed(2));
    const appliedNative = effectiveAppliedBRL > 0
      ? (isInvForeign && invRate > 0 ? Number((effectiveAppliedBRL / invRate).toFixed(2)) : Number(effectiveAppliedBRL.toFixed(2)))
      : inv.applied;
    return {
      value: valueNative,
      applied: appliedNative,
      valueBRL: Number(valueBRL.toFixed(2)),
      appliedBRL: effectiveAppliedBRL > 0 ? Number(effectiveAppliedBRL.toFixed(2)) : undefined,
    };
  }

  // CONSOLIDATED
  const hasNative = inv.value != null && Number(inv.value) > 0;
  const isForeign = inv.currency && inv.currency.toUpperCase() !== "BRL";
  const rate = isForeign ? rateFor(inv.currency, fxRates) : 1;
  const valBRL = (inv as any).valueBRL != null
    ? Number((inv as any).valueBRL)
    : (isForeign && hasNative ? Number((Number(inv.value) * rate).toFixed(2)) : (Number(inv.value) || 0));
  const appBRL = (inv as any).appliedBRL != null
    ? Number((inv as any).appliedBRL)
    : (isForeign && inv.applied != null ? Number((Number(inv.applied) * rate).toFixed(2)) : (inv.applied != null ? Number(inv.applied) : undefined));

  const valNative = hasNative ? Number(inv.value) : (isForeign && rate > 0 ? Number((valBRL / rate).toFixed(2)) : valBRL);
  const appNative = inv.applied != null ? Number(inv.applied) : (isForeign && appBRL != null && rate > 0 ? Number((appBRL / rate).toFixed(2)) : appBRL);

  return {
    value: valNative,
    applied: appNative,
    valueBRL: valBRL,
    appliedBRL: appBRL,
  };
}


export const rawMonthlyData: MonthlySnapshot[] = [
  {
    month: "2024-01", label: "Jan 2024", total: 321640.33,
    investments: [
      { name: "XP Investimento - Prev", value: 82196.37, percentage: 25.56 },
      { name: "Allu Invest", value: 60000.00, percentage: 18.65 },
      { name: "Avenue - Dólar", value: 29165.71, percentage: 9.07 },
      { name: "NuBank - Reserva", value: 26387.37, percentage: 8.20 },
      { name: "XP Investimento - Ações", value: 25564.37, percentage: 7.95 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 25512.14, percentage: 7.93 },
      { name: "Renda Fixa - Nuinvest", value: 18974.63, percentage: 5.90 },
      { name: "Ajx Capital", value: 18000.00, percentage: 5.60 },
      { name: "XP Investimento - FII", value: 17764.10, percentage: 5.52 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 5.44 },
      { name: "Bitcoin - Binance", value: 575.64, percentage: 0.18 },
    ],
  },
  {
    month: "2024-02", label: "Fev 2024", total: 351212.93,
    change: { value: 29572.60, percentage: 8.42 },
    investments: [
      { name: "XP Investimento - Prev", value: 84435.64, percentage: 24.04 },
      { name: "Allu Invest", value: 60000.00, percentage: 17.08 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 43767.52, percentage: 12.46 },
      { name: "Avenue - Dólar", value: 38243.66, percentage: 10.89 },
      { name: "NuBank - Reserva", value: 26387.37, percentage: 7.51 },
      { name: "XP Investimento - Ações", value: 25564.37, percentage: 7.28 },
      { name: "Renda Fixa - Nuinvest", value: 18974.63, percentage: 5.40 },
      { name: "Ajx Capital", value: 18000.00, percentage: 5.13 },
      { name: "XP Investimento - FII", value: 17764.10, percentage: 5.06 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.98 },
      { name: "Bitcoin - Binance", value: 575.64, percentage: 0.16 },
    ],
  },
  {
    month: "2024-03", label: "Mar 2024", total: 376886.52,
    change: { value: 25673.59, percentage: 6.81 },
    investments: [
      { name: "XP Investimento - Prev", value: 84435.64, percentage: 22.40 },
      { name: "NuBank - Reserva", value: 62778.95, percentage: 16.66 },
      { name: "Allu Invest", value: 60000.00, percentage: 15.92 },
      { name: "Avenue - Dólar", value: 39101.56, percentage: 10.37 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 32070.87, percentage: 8.51 },
      { name: "XP Investimento - Ações", value: 25988.24, percentage: 6.90 },
      { name: "Renda Fixa - Nuinvest", value: 18974.63, percentage: 5.03 },
      { name: "Ajx Capital", value: 18000.00, percentage: 4.78 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.64 },
      { name: "XP Investimento - FII", value: 17460.99, percentage: 4.63 },
      { name: "Bitcoin - Binance", value: 575.64, percentage: 0.15 },
    ],
  },
  {
    month: "2024-04", label: "Abr 2024", total: 378385.84,
    change: { value: 1499.32, percentage: 0.40 },
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 26.43 },
      { name: "XP Investimento - Prev", value: 86567.17, percentage: 22.88 },
      { name: "NuBank - Reserva", value: 41955.06, percentage: 11.09 },
      { name: "Avenue - Dólar", value: 40631.85, percentage: 10.74 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 34287.42, percentage: 9.06 },
      { name: "XP IPCA+6,8", value: 25000.00, percentage: 6.61 },
      { name: "Ajx Capital", value: 18000.00, percentage: 4.76 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.62 },
      { name: "XP Investimento - Ações", value: 13868.70, percentage: 3.67 },
      { name: "Bitcoin - Binance", value: 575.64, percentage: 0.15 },
    ],
  },
  {
    month: "2024-05", label: "Mai 2024", total: 404285.56,
    change: { value: 25899.72, percentage: 6.41 },
    fixedIncome: 72.71, variableIncome: 27.29,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 24.73 },
      { name: "XP Investimento - Prev", value: 86567.17, percentage: 21.41 },
      { name: "NuBank - Reserva", value: 54892.33, percentage: 13.58 },
      { name: "Avenue - Dólar", value: 44961.62, percentage: 11.12 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 33431.26, percentage: 8.27 },
      { name: "Ajx Capital", value: 27488.84, percentage: 6.80 },
      { name: "XP IPCA+6,8", value: 25000.00, percentage: 6.18 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.33 },
      { name: "XP Investimento - Ações", value: 13868.70, percentage: 3.43 },
      { name: "Bitcoin - Binance", value: 575.64, percentage: 0.14 },
    ],
  },
  {
    month: "2024-06", label: "Jun 2024", total: 413703.58,
    change: { value: 9418.01, percentage: 2.28 },
    fixedIncome: 71.83, variableIncome: 27.41,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 24.17 },
      { name: "XP Investimento - Prev", value: 87843.87, percentage: 21.23 },
      { name: "NuBank - Reserva", value: 59327.73, percentage: 14.34 },
      { name: "Avenue - Dólar", value: 47818.37, percentage: 11.56 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 34343.83, percentage: 8.30 },
      { name: "Ajx Capital", value: 24488.84, percentage: 5.92 },
      { name: "XP IPCA+6,8", value: 25505.13, percentage: 6.17 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.23 },
      { name: "XP Investimento - Ações", value: 13737.08, percentage: 3.32 },
      { name: "Bybit", value: 3138.72, percentage: 0.76 },
    ],
  },
  {
    month: "2024-07", label: "Jul 2024", total: 405778.65,
    change: { value: -7924.93, percentage: -1.95 },
    fixedIncome: 70.63, variableIncome: 26.22,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 24.64 },
      { name: "XP Investimento - Prev", value: 89360.55, percentage: 22.02 },
      { name: "NuBank - Reserva", value: 47234.50, percentage: 11.64 },
      { name: "Avenue - Dólar", value: 45751.14, percentage: 11.27 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 28735.30, percentage: 7.08 },
      { name: "Ajx Capital", value: 24488.84, percentage: 6.04 },
      { name: "XP IPCA+6,8", value: 25505.13, percentage: 6.29 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.31 },
      { name: "XP Investimento - Ações", value: 14389.08, percentage: 3.55 },
      { name: "Bybit", value: 12814.11, percentage: 3.16 },
    ],
  },
  {
    month: "2024-08", label: "Ago 2024", total: 396568.39,
    change: { value: -9210.25, percentage: -2.32 },
    fixedIncome: 72.07, variableIncome: 24.61,
    brazil: 71.00, exterior: 29.00,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 25.22 },
      { name: "XP Investimento - Prev", value: 91321.38, percentage: 23.03 },
      { name: "Avenue - Dólar", value: 50169.18, percentage: 12.65 },
      { name: "NuBank - Reserva", value: 32740.28, percentage: 8.26 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 28004.33, percentage: 7.06 },
      { name: "XP IPCA+6,8", value: 24835.77, percentage: 6.26 },
      { name: "Ajx Capital", value: 19488.84, percentage: 4.91 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 4.41 },
      { name: "Bybit", value: 19343.50, percentage: 4.88 },
      { name: "XP Investimento - Ações", value: 13165.11, percentage: 3.32 },
    ],
  },
  {
    month: "2024-09", label: "Set 2024", total: 444447.15,
    change: { value: 47878.76, percentage: 10.77 },
    fixedIncome: 62.22, variableIncome: 37.78,
    brazil: 63.40, exterior: 35.13,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 22.50 },
      { name: "XP Investimento - Prev", value: 92278.98, percentage: 20.76 },
      { name: "Avenue - Dólar", value: 60181.86, percentage: 13.54 },
      { name: "Bybit - Cripto", value: 46885.21, percentage: 10.55 },
      { name: "NuBank - Reserva", value: 40379.19, percentage: 9.09 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 38089.16, percentage: 8.57 },
      { name: "XP IPCA+6,8", value: 24377.62, percentage: 5.48 },
      { name: "Ajx Capital", value: 19488.84, percentage: 4.38 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.94 },
      { name: "XP Investimento - Ações", value: 5266.29, percentage: 1.18 },
    ],
  },
  {
    month: "2024-10", label: "Out 2024", total: 442130.33,
    change: { value: -2316.82, percentage: -0.52 },
    fixedIncome: 62.49, variableIncome: 37.51,
    brazil: 62.14, exterior: 37.86,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 22.62 },
      { name: "XP Investimento - Prev", value: 92278.98, percentage: 20.87 },
      { name: "Avenue - Dólar", value: 59776.30, percentage: 13.52 },
      { name: "Bybit - Cripto", value: 48559.33, percentage: 10.98 },
      { name: "NuBank - Reserva", value: 41558.10, percentage: 9.40 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 35303.07, percentage: 7.98 },
      { name: "XP IPCA+6,8", value: 22942.26, percentage: 5.19 },
      { name: "Ajx Capital", value: 19488.84, percentage: 4.41 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.96 },
      { name: "XP Investimento - Ações", value: 4723.45, percentage: 1.07 },
    ],
  },
  {
    month: "2025-01", label: "Jan 2025", total: 455606.49,
    change: { value: 13476.16, percentage: 2.96 },
    fixedIncome: 64.00, variableIncome: 36.00,
    brazil: 57.90, exterior: 42.10,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 21.95 },
      { name: "XP Investimento - Prev", value: 92793.39, percentage: 20.37 },
      { name: "Avenue - Dólar", value: 63575.97, percentage: 13.95 },
      { name: "NuBank - Reserva", value: 54280.49, percentage: 11.91 },
      { name: "Bybit - Cripto", value: 56445.88, percentage: 12.39 },
      { name: "XP IPCA+6,8", value: 23582.21, percentage: 5.18 },
      { name: "Ajx Capital", value: 23188.84, percentage: 5.09 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 19148.38, percentage: 4.20 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.84 },
      { name: "XP Investimento - Ações", value: 5091.33, percentage: 1.12 },
    ],
  },
  {
    month: "2025-02", label: "Fev 2025", total: 440897.08,
    change: { value: -14709.41, percentage: -3.34 },
    fixedIncome: 54.67, variableIncome: 43.97,
    brazil: 49.02, exterior: 49.62,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 22.68, applied: 100000.00, totalReturn: 0.00 },
      { name: "NuBank - Reserva", value: 86113.85, percentage: 19.53, applied: 86113.85, totalReturn: 0.00 },
      { name: "Avenue - Dólar", value: 61312.02, percentage: 13.91, applied: 20000.00, totalReturn: 206.56 },
      { name: "Bybit - Cripto", value: 53863.21, percentage: 12.22, applied: 33050.00, totalReturn: 62.97 },
      { name: "XP Investimento - Prev", value: 48553.55, percentage: 11.01, applied: 43314.14, totalReturn: 12.10 },
      { name: "XP IPCA+6,8", value: 23629.35, percentage: 5.36, applied: 25000.00, totalReturn: -5.48 },
      { name: "Ajx Capital", value: 23188.84, percentage: 5.26, applied: 23188.84, totalReturn: 0.00 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.97, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 15448.14, percentage: 3.50, applied: 13128.85, totalReturn: 17.67 },
      { name: "XP Investimento - Ações", value: 5288.12, percentage: 1.20, applied: 6330.50, totalReturn: -16.47 },
      { name: "Robo - XP", value: 6000.00, percentage: 1.36, applied: 6000.00, totalReturn: 0.00 },
    ],
    growth2025: 67270.90,
  },
  {
    month: "2025-03", label: "Mar 2025", total: 454371.25,
    change: { value: 13474.17, percentage: 2.97 },
    fixedIncome: 67.82, variableIncome: 32.18,
    brazil: 68.95, exterior: 30.11,
    investments: [
      { name: "Allu Invest", value: 100000.00, percentage: 22.01, applied: 100000.00, totalReturn: 0.00 },
      { name: "NuBank - Reserva", value: 85433.83, percentage: 18.80, applied: 85433.83, totalReturn: 0.00 },
      { name: "Avenue - Dólar", value: 56759.04, percentage: 12.49, applied: 25000.00, totalReturn: 127.04 },
      { name: "Bybit - Cripto", value: 51189.12, percentage: 11.27, applied: 38050.00, totalReturn: 34.53 },
      { name: "XP Investimento - Prev", value: 49504.20, percentage: 10.90, applied: 43314.14, totalReturn: 14.29 },
      { name: "Ajx Capital", value: 44716.26, percentage: 9.84, applied: 33188.84, totalReturn: 34.73 },
      { name: "XP IPCA+6,8", value: 24245.40, percentage: 5.34, applied: 25000.00, totalReturn: -3.02 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.85, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 11371.20, percentage: 2.50, applied: 13128.85, totalReturn: -13.39 },
      { name: "XP Investimento - Ações", value: 1788.02, percentage: 0.39, applied: 2074.10, totalReturn: -13.79 },
      { name: "Robo - XP", value: 7598.87, percentage: 1.67, applied: 6000.00, totalReturn: 26.65 },
      { name: "Estratégia Consórcio", value: 4265.31, percentage: 0.94, applied: 4265.31, totalReturn: 0.00 },
    ],
    growth2025: 61416.18,
  },
  {
    month: "2025-04", label: "Abr 2025", total: 530503.16,
    change: { value: 76131.91, percentage: 14.35 },
    fixedIncome: 71.77, variableIncome: 28.23,
    brazil: 72.59, exterior: 26.51,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 29.98, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 91513.20, percentage: 17.25, applied: 91513.20, totalReturn: 0.00 },
      { name: "Bybit - Cripto", value: 61388.73, percentage: 11.57, applied: 43050.00, totalReturn: 42.60, yearStarted: "2024", annualReturn: 21.30 },
      { name: "Avenue - Dólar", value: 55686.72, percentage: 10.50, applied: 25000.00, totalReturn: 122.75, yearStarted: "2021", annualReturn: 24.55 },
      { name: "XP Investimento - Prev", value: 50532.46, percentage: 9.53, applied: 43314.14, totalReturn: 16.67, yearStarted: "2022", annualReturn: 4.17 },
      { name: "Ajx Capital", value: 44716.26, percentage: 8.43, applied: 33188.84, totalReturn: 34.73, yearStarted: "2024", annualReturn: 17.37 },
      { name: "XP IPCA+6,8", value: 24976.43, percentage: 4.71, applied: 25000.00, totalReturn: -0.09, yearStarted: "2024", annualReturn: -0.05 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.30, applied: 17500.00, totalReturn: 0.00, yearStarted: "2024" },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 11189.14, percentage: 2.11, applied: 13128.85, totalReturn: -14.77, yearStarted: "2021", annualReturn: -2.95 },
      { name: "Robo - XP", value: 9138.23, percentage: 1.72, applied: 6000.00, totalReturn: 52.30, yearStarted: "2024", annualReturn: 26.15 },
      { name: "Estratégia Consórcio", value: 4801.33, percentage: 0.91, applied: 4801.33, totalReturn: 0.00, yearStarted: "2024" },
    ],
    growth2025: 128006.80,
  },
  {
    month: "2025-05", label: "Mai 2025", total: 547949.20,
    change: { value: 17446.04, percentage: 3.18 },
    fixedIncome: 69.76, variableIncome: 30.24,
    brazil: 70.65, exterior: 28.37,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 29.03, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 86964.58, percentage: 15.87, applied: 86964.58, totalReturn: 0.00 },
      { name: "Bybit - Cripto", value: 71460.07, percentage: 13.04, applied: 43050.00, totalReturn: 65.99, yearStarted: "2024", annualReturn: 33.00 },
      { name: "Avenue - Dólar", value: 61931.32, percentage: 11.30, applied: 25000.00, totalReturn: 147.73, yearStarted: "2021", annualReturn: 29.55 },
      { name: "XP Investimento - Prev", value: 51356.48, percentage: 9.37, applied: 43314.14, totalReturn: 18.57, yearStarted: "2022", annualReturn: 4.64 },
      { name: "Ajx Capital", value: 44716.26, percentage: 8.16, applied: 33188.84, totalReturn: 34.73, yearStarted: "2024", annualReturn: 17.37 },
      { name: "XP IPCA+6,8", value: 24212.68, percentage: 4.42, applied: 25000.00, totalReturn: -3.15, yearStarted: "2024", annualReturn: -1.57 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.19, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 15110.72, percentage: 2.76, applied: 13128.85, totalReturn: 15.10, yearStarted: "2021", annualReturn: 3.02 },
      { name: "Robo - XP", value: 10258.67, percentage: 1.87, applied: 6000.00, totalReturn: 70.98, yearStarted: "2024", annualReturn: 35.49 },
      { name: "Estratégia Consórcio", value: 5377.76, percentage: 0.98, applied: 5377.76, totalReturn: 0.00 },
    ],
    growth2025: 149425.03,
  },
  {
    month: "2025-06", label: "Jun 2025", total: 559992.94,
    change: { value: 12043.74, percentage: 2.15 },
    fixedIncome: 54.88, variableIncome: 35.79,
    brazil: 72.03, exterior: 27.01,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 28.40, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 66889.12, percentage: 11.94, applied: 66889.12, totalReturn: 0.00 },
      { name: "Avenue - Dólar", value: 68188.58, percentage: 12.18, applied: 30000.00, totalReturn: 127.30, yearStarted: "2021", annualReturn: 25.46 },
      { name: "Ajx Capital", value: 76007.79, percentage: 13.57, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Bybit - Cripto", value: 67585.74, percentage: 12.07, applied: 43050.00, totalReturn: 56.99, yearStarted: "2024", annualReturn: 28.50 },
      { name: "XP Investimento - Prev", value: 52258.86, percentage: 9.33, applied: 43314.14, totalReturn: 20.65, yearStarted: "2022", annualReturn: 5.16 },
      { name: "Robo - XP", value: 33193.37, percentage: 5.93, applied: 30416.50, totalReturn: 9.13, yearStarted: "2024", annualReturn: 4.56 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.13, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 13931.06, percentage: 2.49, applied: 13128.85, totalReturn: 6.11, yearStarted: "2021", annualReturn: 1.22 },
      { name: "Estratégia Consórcio", value: 5377.76, percentage: 0.96, applied: 5377.76, totalReturn: 0.00 },
    ],
    growth2025: 157127.73,
  },
  {
    month: "2025-07", label: "Jul 2025", total: 588695.81,
    change: { value: 28702.87, percentage: 4.88 },
    fixedIncome: 66.83, variableIncome: 33.17,
    brazil: 73.66, exterior: 25.23,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 27.02, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 98625.63, percentage: 16.75, applied: 98625.63, totalReturn: 0.00 },
      { name: "Avenue - Dólar", value: 68648.31, percentage: 12.00, applied: 30000.00, totalReturn: 128.83, yearStarted: "2021", annualReturn: 25.77 },
      { name: "Ajx Capital", value: 76007.79, percentage: 12.91, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Bybit - Cripto", value: 62156.32, percentage: 10.22, applied: 25274.01, totalReturn: 138.02, yearStarted: "2024", annualReturn: 69.01 },
      { name: "XP Investimento - Prev", value: 53206.57, percentage: 9.04, applied: 43314.14, totalReturn: 22.84, yearStarted: "2022", annualReturn: 5.71 },
      { name: "Robo - XP", value: 29274.21, percentage: 4.97, applied: 30416.50, totalReturn: -3.76, yearStarted: "2024", annualReturn: -1.88 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.97, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 17685.71, percentage: 3.00, applied: 10607.97, totalReturn: 66.72, yearStarted: "2021", annualReturn: 13.34 },
      { name: "Estratégia Consórcio", value: 6530.61, percentage: 1.11, applied: 6530.61, totalReturn: 0.00 },
    ],
    growth2025: 173238.11,
  },
  {
    month: "2025-08", label: "Ago 2025", total: 594610.98,
    change: { value: 5915.17, percentage: 0.99 },
    fixedIncome: 67.56, variableIncome: 32.44,
    brazil: 74.84, exterior: 23.96,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 26.75, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 105837.82, percentage: 17.80, applied: 89962.15, totalReturn: 17.65, yearStarted: "2024", annualReturn: 8.82 },
      { name: "Avenue - Dólar", value: 68804.22, percentage: 13.25, applied: 35000.00, totalReturn: 96.58, yearStarted: "2021", annualReturn: 19.32 },
      { name: "Ajx Capital", value: 76007.79, percentage: 12.78, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Bybit - Cripto", value: 71030.89, percentage: 10.26, applied: 25274.01, totalReturn: 141.48, yearStarted: "2024", annualReturn: 70.74 },
      { name: "XP Investimento - Prev", value: 53677.27, percentage: 9.03, applied: 43314.14, totalReturn: 23.93, yearStarted: "2022", annualReturn: 5.98 },
      { name: "Robo - XP", value: 25300.13, percentage: 4.25, applied: 29482.14, totalReturn: -14.18, yearStarted: "2024", annualReturn: -7.09 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.94, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 10285.17, percentage: 1.73, applied: 5303.98, totalReturn: 93.91, yearStarted: "2021", annualReturn: 18.78 },
      { name: "Estratégia Consórcio", value: 7107.03, percentage: 1.20, applied: 7107.03, totalReturn: 0.00 },
    ],
    growth2025: 188478.69,
  },
  {
    month: "2025-09", label: "Set 2025", total: 616753.73,
    change: { value: 22142.75, percentage: 3.59 },
    fixedIncome: 65.89, variableIncome: 34.11,
    brazil: 74.79, exterior: 23.95,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 25.79, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 109068.21, percentage: 17.68, applied: 93962.15, totalReturn: 16.08, yearStarted: "2024", annualReturn: 8.04 },
      { name: "Avenue - Dólar", value: 69162.52, percentage: 14.41, applied: 35000.00, totalReturn: 97.61, yearStarted: "2021", annualReturn: 19.52 },
      { name: "Ajx Capital", value: 76007.79, percentage: 12.32, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Bybit - Cripto", value: 85456.27, percentage: 10.66, applied: 25274.01, totalReturn: 160.12, yearStarted: "2024", annualReturn: 80.06 },
      { name: "XP Investimento - Prev", value: 54486.02, percentage: 8.83, applied: 43314.14, totalReturn: 25.79, yearStarted: "2022", annualReturn: 6.45 },
      { name: "Robo - XP", value: 28280.10, percentage: 4.59, applied: 29482.14, totalReturn: -4.08, yearStarted: "2024", annualReturn: -2.04 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.84, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 9994.45, percentage: 1.62, applied: 5303.98, totalReturn: 88.43, yearStarted: "2021", annualReturn: 17.69 },
      { name: "Estratégia Consórcio", value: 7737.71, percentage: 1.25, applied: 7737.71, totalReturn: 0.00 },
    ],
    growth2025: 205990.76,
  },
  {
    month: "2025-10", label: "Out 2025", total: 609483.93,
    change: { value: -7269.80, percentage: -1.19 },
    fixedIncome: 66.45, variableIncome: 33.55,
    brazil: 74.83, exterior: 23.80,
    investments: [
      { name: "Allu Invest", value: 159060.66, percentage: 26.10, applied: 100000.00, totalReturn: 59.06, yearStarted: "2022", annualReturn: 14.77 },
      { name: "NuBank - Reserva", value: 106127.64, percentage: 17.41, applied: 93962.15, totalReturn: 12.95, yearStarted: "2024", annualReturn: 6.47 },
      { name: "Avenue - Dólar", value: 67672.30, percentage: 13.24, applied: 35000.00, totalReturn: 93.35, yearStarted: "2021", annualReturn: 18.67 },
      { name: "Ajx Capital", value: 76007.79, percentage: 12.47, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Bybit - Cripto", value: 76002.98, percentage: 10.34, applied: 25274.01, totalReturn: 149.28, yearStarted: "2024", annualReturn: 74.64 },
      { name: "XP Investimento - Prev", value: 55502.12, percentage: 9.11, applied: 43314.14, totalReturn: 28.14, yearStarted: "2022", annualReturn: 7.03 },
      { name: "Robo - XP", value: 34221.90, percentage: 5.61, applied: 29482.14, totalReturn: 16.08, yearStarted: "2024", annualReturn: 8.04 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.87, applied: 17500.00, totalReturn: 0.00 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 9074.40, percentage: 1.49, applied: 5303.98, totalReturn: 71.09, yearStarted: "2021", annualReturn: 14.22 },
      { name: "Estratégia Consórcio", value: 8314.14, percentage: 1.36, applied: 8314.14, totalReturn: 0.00 },
    ],
    growth2025: 198144.53,
  },
  {
    month: "2025-11", label: "Nov 2025", total: 547643.18,
    change: { value: -61840.75, percentage: -11.29 },
    fixedIncome: 64.66, variableIncome: 35.34,
    brazil: 74.16, exterior: 24.22,
    investments: [
      { name: "NuBank - Reserva", value: 157499.71, percentage: 28.76, applied: 138599.75, totalReturn: 13.64, yearStarted: "2024", annualReturn: 6.82 },
      { name: "Avenue - Dólar", value: 66186.07, percentage: 15.01, applied: 35000.00, totalReturn: 89.10, yearStarted: "2021", annualReturn: 17.82 },
      { name: "Ajx Capital", value: 76007.79, percentage: 13.88, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Allu Invest", value: 56212.12, percentage: 10.26, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "XP Investimento - Prev", value: 55502.12, percentage: 10.13, applied: 43314.14, totalReturn: 28.14, yearStarted: "2022", annualReturn: 7.03 },
      { name: "Bybit - Cripto", value: 69443.33, percentage: 9.76, applied: 25274.01, totalReturn: 111.46, yearStarted: "2024", annualReturn: 55.73 },
      { name: "Robo - XP", value: 34221.90, percentage: 6.25, applied: 29482.14, totalReturn: 16.08, yearStarted: "2024", annualReturn: 8.04 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.20, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 8902.48, percentage: 1.63, applied: 8314.14, totalReturn: 7.08, yearStarted: "2024", annualReturn: 3.54 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 6167.66, percentage: 1.13, applied: 5303.98, totalReturn: 16.28, yearStarted: "2021", annualReturn: 3.26 },
    ],
    growth2025: 151666.18,
  },
  {
    month: "2025-12", label: "Dez 2025", total: 556870.29,
    change: { value: 9227.11, percentage: 1.66 },
    fixedIncome: 63.66, variableIncome: 36.34,
    brazil: 74.28, exterior: 24.12,
    investments: [
      { name: "NuBank - Reserva", value: 157499.71, percentage: 28.28, applied: 138599.75, totalReturn: 13.64, yearStarted: "2024", annualReturn: 6.82 },
      { name: "Avenue - Dólar", value: 68215.07, percentage: 16.74, applied: 35000.00, totalReturn: 94.90, yearStarted: "2021", annualReturn: 18.98 },
      { name: "Ajx Capital", value: 76007.79, percentage: 13.65, applied: 53188.84, totalReturn: 42.90, yearStarted: "2024", annualReturn: 21.45 },
      { name: "Allu Invest", value: 56212.12, percentage: 10.09, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "XP Investimento - Prev", value: 55886.31, percentage: 10.04, applied: 43314.14, totalReturn: 29.03, yearStarted: "2022", annualReturn: 7.26 },
      { name: "Bybit - Cripto", value: 79222.94, percentage: 9.74, applied: 25274.01, totalReturn: 114.54, yearStarted: "2024", annualReturn: 57.27 },
      { name: "Robo - XP", value: 30694.02, percentage: 5.51, applied: 29482.14, totalReturn: 4.11, yearStarted: "2024", annualReturn: 2.06 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.14, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 8902.48, percentage: 1.60, applied: 8314.14, totalReturn: 7.08, yearStarted: "2024", annualReturn: 3.54 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 6729.85, percentage: 1.21, applied: 5303.98, totalReturn: 26.88, yearStarted: "2021", annualReturn: 5.38 },
    ],
    growth2025: 160893.29,
  },
  {
    month: "2026-01", label: "Jan 2026", total: 577816.63,
    change: { value: 20946.34, percentage: 3.63 },
    fixedIncome: 66.04, variableIncome: 33.96,
    brazil: 74.74, exterior: 23.72,
    investments: [
      { name: "NuBank - Reserva", value: 173062.96, percentage: 29.95, applied: 138599.75, totalReturn: 24.87, yearStarted: "2024", annualReturn: 12.43 },
      { name: "Avenue - Dólar", value: 67140.05, percentage: 15.25, applied: 35000.00, totalReturn: 91.83, yearStarted: "2021", annualReturn: 18.37 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.01, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "XP Investimento - Prev", value: 56671.02, percentage: 9.81, applied: 43314.14, totalReturn: 30.84, yearStarted: "2022", annualReturn: 7.71 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.73, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Bybit - Cripto", value: 76816.61, percentage: 9.66, applied: 25274.01, totalReturn: 120.85, yearStarted: "2024", annualReturn: 60.42 },
      { name: "Robo - XP", value: 27720.12, percentage: 4.80, applied: 29482.14, totalReturn: -5.98, yearStarted: "2024", annualReturn: -2.99 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.03, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 8902.48, percentage: 1.54, applied: 8314.14, totalReturn: 7.08, yearStarted: "2024", annualReturn: 3.54 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 7059.05, percentage: 1.22, applied: 5303.98, totalReturn: 33.09, yearStarted: "2021", annualReturn: 6.62 },
    ],
    growth2025: 159118.33,
  },
  {
    month: "2026-02", label: "Fev 2026", total: 573573.96,
    change: { value: -4242.67, percentage: -0.73 },
    fixedIncome: 66.67, variableIncome: 33.33,
    brazil: 74.42, exterior: 24.03,
    investments: [
      { name: "NuBank - Reserva", value: 173062.96, percentage: 30.17, applied: 138599.75, totalReturn: 24.87, yearStarted: "2024", annualReturn: 12.43 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.12, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "Avenue - Dólar", value: 66522.99, percentage: 14.21, applied: 35000.00, totalReturn: 90.07, yearStarted: "2021", annualReturn: 18.01 },
      { name: "XP Investimento - Prev", value: 57470.55, percentage: 10.02, applied: 43314.14, totalReturn: 32.68, yearStarted: "2022", annualReturn: 8.17 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.80, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Binance", value: 10014.86, valueBRL: 55305.09, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.66, totalReturn: 60.60, yearStarted: "2024", annualReturn: 30.30 },
      { name: "Bybit - Cripto", value: 15511.52, percentage: 2.70, applied: 10000.00, totalReturn: 55.12, yearStarted: "2024", annualReturn: 27.56 },
      { name: "Robo - XP", value: 29294.98, percentage: 5.11, applied: 29482.14, totalReturn: -0.63, yearStarted: "2024", annualReturn: -0.32 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.05, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 8902.48, percentage: 1.55, applied: 8314.14, totalReturn: 7.08, yearStarted: "2024", annualReturn: 3.54 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 7059.05, percentage: 1.23, applied: 5303.98, totalReturn: 33.09, yearStarted: "2021", annualReturn: 6.62 },
    ],
    growth2025: 154875.66,
  },
  {
    month: "2026-03", label: "Mar 2026", total: 556249.46,
    change: { value: -620.83, percentage: -0.11 },
    fixedIncome: 66.89, variableIncome: 33.11,
    brazil: 74.11, exterior: 24.29,
    investments: [
      { name: "NuBank - Reserva", value: 162684.49, percentage: 29.25, applied: 128221.28, totalReturn: 26.88, yearStarted: "2024", annualReturn: 13.44 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.59, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "Avenue - Dólar", value: 12280.27, valueBRL: 63024.90, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 14.48, totalReturn: 41.01, yearStarted: "2021", annualReturn: 26.01 },
      { name: "XP Investimento - Prev", value: 57516.39, percentage: 10.34, applied: 43314.14, totalReturn: 32.79, yearStarted: "2022", annualReturn: 8.20 },
      { name: "Allu Invest", value: 56212.12, percentage: 10.11, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Bybit - Cripto", value: 55816.61, percentage: 10.03, applied: 25274.01, totalReturn: 120.85, yearStarted: "2024", annualReturn: 60.42 },
      { name: "Robo - XP", value: 26103.62, percentage: 4.69, applied: 29482.14, totalReturn: -11.46, yearStarted: "2024", annualReturn: -5.73 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.15, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 8902.48, percentage: 1.60, applied: 8314.14, totalReturn: 7.08, yearStarted: "2024", annualReturn: 3.54 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 4261.63, percentage: 0.77, applied: 5303.98, totalReturn: -19.65, yearStarted: "2021", annualReturn: -3.93 },
    ],
    growth2025: 147929.63,
  },
  {
    month: "2026-04", label: "Abr 2026", total: 561480.12,
    change: { value: 5230.66, percentage: 0.94 },
    fixedIncome: 67.00, variableIncome: 33.00,
    brazil: 75.00, exterior: 25.00,
    investments: [
      { name: "NuBank - Reserva", value: 168000.00, percentage: 29.92, applied: 132000.00, totalReturn: 27.27, yearStarted: "2024", annualReturn: 13.64 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.45, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "Avenue - Dólar", value: 12400.00, valueBRL: 64108.00, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 11.42, totalReturn: 43.43, yearStarted: "2021", annualReturn: 8.68 },
      { name: "XP Investimento - Prev", value: 58200.00, percentage: 10.37, applied: 43314.14, totalReturn: 34.37, yearStarted: "2022", annualReturn: 8.59 },
      { name: "Allu Invest", value: 56212.12, percentage: 10.01, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Binance", value: 10014.86, valueBRL: 55305.09, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.85, totalReturn: 60.60, yearStarted: "2024", annualReturn: 30.30 },
      { name: "Robo - XP", value: 26500.00, percentage: 4.72, applied: 29482.14, totalReturn: -10.11, yearStarted: "2024", annualReturn: -5.06 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.12, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 12000.00, percentage: 2.14, applied: 11500.00, totalReturn: 4.35, yearStarted: "2024", annualReturn: 2.17 },
      { name: "Sofisa (Hinode)", value: 16421.17, percentage: 2.91, applied: 13689.74, totalReturn: 19.95, yearStarted: "2024", annualReturn: 4.99 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1014.07, valueBRL: 5600.00, applied: 960.00, appliedBRL: 5303.98, currency: "USD", mode: "DETAILED", percentage: 0.90, totalReturn: 5.58, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 153160.29,
  },
  {
    month: "2026-05", label: "Mai 2026", total: 566890.45,
    change: { value: 5410.33, percentage: 0.96 },
    fixedIncome: 66.90, variableIncome: 33.10,
    brazil: 74.80, exterior: 25.20,
    investments: [
      { name: "NuBank - Reserva", value: 172000.00, percentage: 30.34, applied: 135000.00, totalReturn: 27.41, yearStarted: "2024", annualReturn: 13.70 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.30, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "Avenue - Dólar", value: 12510.00, valueBRL: 65177.10, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 11.50, totalReturn: 45.82, yearStarted: "2021", annualReturn: 9.16 },
      { name: "XP Investimento - Prev", value: 59000.00, percentage: 10.41, applied: 43314.14, totalReturn: 36.21, yearStarted: "2022", annualReturn: 9.05 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.92, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Binance", value: 10014.86, valueBRL: 55305.09, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.76, totalReturn: 60.60, yearStarted: "2024", annualReturn: 30.30 },
      { name: "Robo - XP", value: 27000.00, percentage: 4.76, applied: 29482.14, totalReturn: -8.42, yearStarted: "2024", annualReturn: -4.21 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.09, applied: 17500.00, totalReturn: 0.00 },
      { name: "Estratégia Consórcio", value: 14000.00, percentage: 2.47, applied: 13500.00, totalReturn: 3.70, yearStarted: "2024", annualReturn: 1.85 },
      { name: "Sofisa (Hinode)", value: 13452.40, percentage: 2.36, applied: 13689.74, totalReturn: -1.73, yearStarted: "2024", annualReturn: -0.87 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1014.07, valueBRL: 5600.00, applied: 960.00, appliedBRL: 5303.98, currency: "USD", mode: "DETAILED", percentage: 0.90, totalReturn: 5.58, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 158570.62,
  },
  {
    month: "2026-06", label: "Jun 2026", total: 572450.80,
    change: { value: 5560.35, percentage: 0.98 },
    fixedIncome: 66.80, variableIncome: 33.20,
    brazil: 74.70, exterior: 25.30,
    investments: [
      { name: "NuBank - Reserva", value: 176000.00, percentage: 30.74, applied: 138000.00, totalReturn: 27.54, yearStarted: "2024", annualReturn: 13.77 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.15, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "Avenue - Dólar", value: 12600.00, valueBRL: 66150.00, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 11.56, totalReturn: 48.00, yearStarted: "2021", annualReturn: 9.60 },
      { name: "XP Investimento - Prev", value: 59800.00, percentage: 10.45, applied: 44625.04, totalReturn: 34.01, yearStarted: "2022", annualReturn: 8.50 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.82, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Binance", value: 10014.86, valueBRL: 55305.09, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.33, totalReturn: 60.60, yearStarted: "2024", annualReturn: 30.30 },
      { name: "Coinbase", value: 3861.70, valueBRL: 21046.26, applied: 2584.21, appliedBRL: 13150.80, currency: "USD", mode: "DETAILED", percentage: 3.68, totalReturn: 60.04, yearStarted: "2024", annualReturn: 18.50 },
      { name: "Estratégia Consórcio", value: 16000.00, percentage: 2.79, applied: 15500.00, totalReturn: 3.23, yearStarted: "2024", annualReturn: 1.61 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.06, applied: 17500.00, totalReturn: 0.00 },
      { name: "Sofisa (Hinode)", value: 16297.32, percentage: 2.85, applied: 13689.74, totalReturn: 19.05, yearStarted: "2024", annualReturn: 4.75 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1014.07, valueBRL: 5600.00, applied: 960.00, appliedBRL: 5303.98, currency: "USD", mode: "DETAILED", percentage: 0.90, totalReturn: 5.58, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 164130.97,
  },
  {
    month: "2026-07", label: "Jul 2026", total: 578120.30,
    change: { value: 5669.50, percentage: 0.99 },
    fixedIncome: 66.70, variableIncome: 33.30,
    brazil: 74.50, exterior: 25.50,
    investments: [
      { name: "NuBank - Reserva", value: 180000.00, percentage: 31.14, applied: 140000.00, totalReturn: 28.57, yearStarted: "2024", annualReturn: 14.28 },
      { name: "Ajx Capital", value: 86732.22, percentage: 15.00, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 7.13 },
      { name: "Avenue - Dólar", value: 12620.00, valueBRL: 67517.00, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 11.68, totalReturn: 51.06, yearStarted: "2021", annualReturn: 10.21 },
      { name: "XP Investimento - Prev", value: 60500.00, percentage: 10.46, applied: 44625.04, totalReturn: 35.57, yearStarted: "2022", annualReturn: 8.89 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.72, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 10.13 },
      { name: "Binance", value: 10052.40, valueBRL: 55512.30, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.60, totalReturn: 61.20, yearStarted: "2024", annualReturn: 30.60 },
      { name: "Coinbase", value: 3861.70, valueBRL: 21046.26, applied: 2584.21, appliedBRL: 13150.80, currency: "USD", mode: "DETAILED", percentage: 3.64, totalReturn: 60.04, yearStarted: "2024", annualReturn: 18.50 },
      { name: "Estratégia Consórcio", value: 17500.00, percentage: 3.03, applied: 17500.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.03, applied: 17500.00, totalReturn: 0.00 },
      { name: "Sofisa (Hinode)", value: 16297.32, percentage: 2.82, applied: 13689.74, totalReturn: 19.05, yearStarted: "2024", annualReturn: 4.75 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1014.07, valueBRL: 5600.00, applied: 960.00, appliedBRL: 5303.98, currency: "USD", mode: "DETAILED", percentage: 0.90, totalReturn: 5.58, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 169800.47,
  },
  {
    month: "2026-08", label: "Ago 2026", total: 584445.06,
    change: { value: 6324.76, percentage: 1.09 },
    fixedIncome: 66.60, variableIncome: 33.40,
    brazil: 74.40, exterior: 25.60,
    investments: [
      { name: "NuBank - Reserva", value: 205000.00, percentage: 35.11, applied: 150000.00, totalReturn: 36.67, yearStarted: "2024", annualReturn: 12.22 },
      { name: "Ajx Capital", value: 86732.22, percentage: 14.85, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 4.94 },
      { name: "Avenue - Dólar", value: 12650.00, valueBRL: 68310.00, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 11.70, totalReturn: 52.83, yearStarted: "2021", annualReturn: 8.35 },
      { name: "XP Investimento - Prev", value: 61200.00, percentage: 10.48, applied: 44625.04, totalReturn: 37.14, yearStarted: "2022", annualReturn: 6.84 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.63, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 7.41 },
      { name: "Binance", value: 10115.80, valueBRL: 55860.00, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.56, totalReturn: 62.21, yearStarted: "2024", annualReturn: 31.10 },
      { name: "Coinbase", value: 3861.70, valueBRL: 21046.26, applied: 2584.21, appliedBRL: 13150.80, currency: "USD", mode: "DETAILED", percentage: 3.60, totalReturn: 60.04, yearStarted: "2024", annualReturn: 18.50 },
      { name: "Estratégia Consórcio", value: 18500.00, percentage: 3.17, applied: 18500.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 3.00, applied: 17500.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Sofisa (Hinode)", value: 16297.32, percentage: 2.79, applied: 13689.74, totalReturn: 19.05, yearStarted: "2024", annualReturn: 4.75 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1014.07, valueBRL: 5600.00, applied: 960.00, appliedBRL: 5303.98, currency: "USD", mode: "DETAILED", percentage: 0.90, totalReturn: 5.58, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 175570.32,
  },
  {
    month: "2026-09", label: "Set 2026", total: 587744.60,
    change: { value: 3299.54, percentage: 0.56 },
    fixedIncome: 66.50, variableIncome: 33.50,
    brazil: 74.30, exterior: 25.70,
    investments: [
      { name: "NuBank - Reserva", value: 210000.00, percentage: 35.75, applied: 152500.00, totalReturn: 37.70, yearStarted: "2024", annualReturn: 12.57 },
      { name: "Ajx Capital", value: 86732.22, percentage: 14.77, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 4.94 },
      { name: "Avenue - Dólar", value: 12670.00, valueBRL: 68671.40, applied: 8709.06, appliedBRL: 44696.64, currency: "USD", mode: "DETAILED", percentage: 11.69, totalReturn: 53.64, yearStarted: "2021", annualReturn: 8.48 },
      { name: "XP Investimento - Prev", value: 61500.00, percentage: 10.47, applied: 44625.04, totalReturn: 37.81, yearStarted: "2022", annualReturn: 6.96 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.57, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 7.41 },
      { name: "Binance", value: 10080.50, valueBRL: 55665.00, applied: 6786.80, appliedBRL: 34436.22, currency: "USD", mode: "DETAILED", percentage: 9.48, totalReturn: 61.65, yearStarted: "2024", annualReturn: 30.82 },
      { name: "Coinbase", value: 3861.70, valueBRL: 21046.26, applied: 2584.21, appliedBRL: 13150.80, currency: "USD", mode: "DETAILED", percentage: 3.58, totalReturn: 60.04, yearStarted: "2024", annualReturn: 18.50 },
      { name: "Estratégia Consórcio", value: 18800.00, percentage: 3.20, applied: 18800.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.98, applied: 17500.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Sofisa (Hinode)", value: 16297.32, percentage: 2.77, applied: 13689.74, totalReturn: 19.05, yearStarted: "2024", annualReturn: 4.75 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1014.07, valueBRL: 5600.00, applied: 960.00, appliedBRL: 5303.98, currency: "USD", mode: "DETAILED", percentage: 0.90, totalReturn: 5.58, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 179064.86,
  },
  {
    month: "2026-10", label: "Out 2026", total: 593553.38,
    change: { value: 5808.78, percentage: 0.99 },
    fixedIncome: 66.50, variableIncome: 33.50,
    brazil: 74.30, exterior: 25.70,
    investments: [
      { name: "NuBank - Reserva", value: 214323.15, percentage: 34.66, applied: 155713.98, totalReturn: 37.64, yearStarted: "2024", annualReturn: 12.26 },
      { name: "Ajx Capital", value: 86732.22, percentage: 14.03, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 4.94 },
      { name: "Avenue - Dólar", value: 12519.00, valueBRL: 67001.69, applied: 8947.79, appliedBRL: 47888.57, currency: "USD", mode: "DETAILED", percentage: 10.75, totalReturn: 39.91, yearStarted: "2021", annualReturn: 8.50 },
      { name: "XP Investimento - Prev", value: 61844.08, percentage: 10.00, applied: 44625.04, totalReturn: 38.59, yearStarted: "2022", annualReturn: 7.10 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.09, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 7.41 },
      { name: "Binance", value: 10293.07, valueBRL: 55088.50, applied: 5794.95, appliedBRL: 31014.57, currency: "USD", mode: "DETAILED", percentage: 8.90, totalReturn: 77.62, yearStarted: "2024", annualReturn: 33.75 },
      { name: "Coinbase", value: 3744.28, valueBRL: 20039.37, applied: 2213.03, appliedBRL: 11844.14, currency: "USD", mode: "DETAILED", percentage: 3.24, totalReturn: 69.19, yearStarted: "2024", annualReturn: 18.50 },
      { name: "Estratégia Consórcio", value: 19010.80, percentage: 3.07, applied: 19010.80, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.83, applied: 17500.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Sofisa (Hinode)", value: 16297.32, percentage: 2.64, applied: 13689.74, totalReturn: 19.05, yearStarted: "2024", annualReturn: 4.75 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 953.26, valueBRL: 5101.85, applied: 892.56, appliedBRL: 4776.98, currency: "USD", mode: "DETAILED", percentage: 0.82, totalReturn: 6.80, yearStarted: "2021", annualReturn: 1.12 },
    ],
    growth2025: 184231.98,
  },
  {
    month: "2026-11", label: "Nov 2026", total: 589042.44,
    change: { value: -4510.94, percentage: -0.76 },
    fixedIncome: 66.50, variableIncome: 33.50,
    brazil: 74.30, exterior: 25.70,
    investments: [
      { name: "NuBank - Reserva", value: 214323.15, percentage: 36.38, applied: 155713.98, totalReturn: 37.64, yearStarted: "2024", annualReturn: 12.26 },
      { name: "Ajx Capital", value: 86732.22, percentage: 14.72, applied: 75910.14, totalReturn: 14.26, yearStarted: "2024", annualReturn: 4.94 },
      { name: "Avenue - Dólar", value: 11446.08, valueBRL: 62888.20, applied: 8947.79, appliedBRL: 47888.57, currency: "USD", mode: "DETAILED", percentage: 10.68, totalReturn: 31.32, yearStarted: "2021", annualReturn: 6.90 },
      { name: "XP Investimento - Prev", value: 61844.08, percentage: 10.50, applied: 44625.04, totalReturn: 38.59, yearStarted: "2022", annualReturn: 7.10 },
      { name: "Allu Invest", value: 56212.12, percentage: 9.54, applied: 40000.00, totalReturn: 40.53, yearStarted: "2022", annualReturn: 7.41 },
      { name: "Binance", value: 10025.89, valueBRL: 55085.26, applied: 5794.95, appliedBRL: 31014.57, currency: "USD", mode: "DETAILED", percentage: 9.35, totalReturn: 77.61, yearStarted: "2024", annualReturn: 33.75 },
      { name: "Coinbase", value: 3593.63, valueBRL: 19744.47, applied: 2213.03, appliedBRL: 11844.14, currency: "USD", mode: "DETAILED", percentage: 3.35, totalReturn: 66.70, yearStarted: "2024", annualReturn: 17.90 },
      { name: "Estratégia Consórcio", value: 19010.80, percentage: 3.23, applied: 19010.80, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Cripto - Pedro", value: 17500.00, percentage: 2.97, applied: 17500.00, totalReturn: 0.00, yearStarted: "2024", annualReturn: 0.00 },
      { name: "Sofisa (Hinode)", value: 16297.32, percentage: 2.77, applied: 13689.74, totalReturn: 19.05, yearStarted: "2024", annualReturn: 4.75 },
      { name: "Bitcoin - (API Mercado Bitcoin)", value: 1020.10, valueBRL: 5604.76, applied: 892.56, appliedBRL: 4776.98, currency: "USD", mode: "DETAILED", percentage: 0.95, totalReturn: 17.33, yearStarted: "2021", annualReturn: 2.80 },
    ],
    growth2025: 179721.04,
  },
];

export const monthlyData: MonthlySnapshot[] = (() => {
  const result: MonthlySnapshot[] = [];
  for (let idx = 0; idx < rawMonthlyData.length; idx++) {
    const snap = rawMonthlyData[idx];
    const prevSnap = idx > 0 ? result[idx - 1] : undefined;

    const normInvs = snap.investments.map((inv) => {
      const totals = resolveInvestmentTotals(inv);
      const incomeType = inferIncomeType(inv.name, inv.incomeType, inv.currency);
      const region = inferRegion(inv.name, inv.region, inv.currency);
      return {
        ...inv,
        incomeType,
        region,
        value: totals.value,
        applied: totals.applied,
        valueBRL: totals.valueBRL,
        appliedBRL: totals.appliedBRL,
      };
    });

    const totalBRL = Number(normInvs.reduce((sum, i) => sum + i.valueBRL, 0).toFixed(2));

    const invsWithPct = normInvs.map((inv) => ({
      ...inv,
      percentage: totalBRL > 0 ? Number(((inv.valueBRL / totalBRL) * 100).toFixed(2)) : 0,
    }));

    let change = snap.change;
    if (prevSnap) {
      const changeVal = Number((totalBRL - prevSnap.total).toFixed(2));
      const changePct = prevSnap.total > 0 ? Number(((changeVal / prevSnap.total) * 100).toFixed(2)) : 0;
      change = { value: changeVal, percentage: changePct };
    }

    const fixedBRL = invsWithPct
      .filter((i) => i.incomeType === "fixed")
      .reduce((s, i) => s + i.valueBRL, 0);

    const fixedIncome = totalBRL > 0 ? Number(((fixedBRL / totalBRL) * 100).toFixed(2)) : snap.fixedIncome;
    const variableIncome = fixedIncome != null ? Number((100 - fixedIncome).toFixed(2)) : snap.variableIncome;

    const brazilBRL = invsWithPct
      .filter((i) => i.region === "brazil")
      .reduce((s, i) => s + i.valueBRL, 0);

    const brazil = totalBRL > 0 ? Number(((brazilBRL / totalBRL) * 100).toFixed(2)) : snap.brazil;
    const exterior = brazil != null ? Number((100 - brazil).toFixed(2)) : snap.exterior;

    result.push({
      ...snap,
      total: totalBRL,
      change,
      fixedIncome,
      variableIncome,
      brazil,
      exterior,
      investments: invsWithPct,
    });
  }
  return result;
})();

export const evolutionData = monthlyData.map(m => ({
  month: m.label,
  total: m.total,
}));

export const CHART_COLORS = [
  "hsl(160, 84%, 39%)",
  "hsl(200, 80%, 55%)",
  "hsl(35, 92%, 55%)",
  "hsl(280, 65%, 60%)",
  "hsl(340, 75%, 55%)",
  "hsl(45, 93%, 58%)",
  "hsl(190, 80%, 45%)",
  "hsl(15, 85%, 55%)",
  "hsl(260, 70%, 55%)",
  "hsl(120, 60%, 45%)",
  "hsl(0, 70%, 50%)",
  "hsl(60, 80%, 45%)",
];

export function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatCurrency(value: number, currency?: string): string {
  const cur = (currency || "BRL").toUpperCase();
  try {
    const locale = cur === "BRL" ? "pt-BR" : cur === "EUR" ? "de-DE" : cur === "GBP" ? "en-GB" : "en-US";
    return value.toLocaleString(locale, { style: "currency", currency: cur });
  } catch {
    return `${cur} ${value.toFixed(2)}`;
  }
}

export function formatPercent(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

const MONTH_NAMES_PT: Record<string, string> = {
  "01": "Jan", "02": "Fev", "03": "Mar", "04": "Abr",
  "05": "Mai", "06": "Jun", "07": "Jul", "08": "Ago",
  "09": "Set", "10": "Out", "11": "Nov", "12": "Dez",
};

export function getCleanMonthLabel(monthStr: string, fallbackLabel?: string): string {
  if (!monthStr || !monthStr.includes("-")) return fallbackLabel || monthStr;
  const parts = monthStr.split("-");
  if (parts.length >= 2) {
    const year = parts[0];
    const month = parts[1];
    const monthName = MONTH_NAMES_PT[month];
    if (monthName) return `${monthName} ${year}`;
  }
  return fallbackLabel || monthStr;
}
