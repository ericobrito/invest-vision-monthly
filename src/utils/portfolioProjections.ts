import { inferIncomeType, type MonthlySnapshot, type Position } from "@/data/investments";
import { FALLBACK_USD_BRL } from "@/config/marketDefaults";

/** User-selected reference: highest known closing price, not intraday high. */
export const ABTC11_HIGHEST_CLOSE = 130.18;

export interface VariableAssetPeakDetail {
  name: string;
  current: number;
  peak: number;
  gap: number;
  quoteAvailable: boolean;
}

export interface PeakProjectionResult {
  projectedTotalAtPeak: number;
  totalVariablePeakGap: number;
  projectedGainPct: number;
  assetDetails: VariableAssetPeakDetail[];
}

export interface ApiPeakQuote {
  currentPrice: number;
  peakPrice: number;
  currency?: string;
}

export function normalizePeakSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/(?:\.SA|-SA)$/, "").replace("BRK.B", "BRK-B");
}

function isExcluded(name: string): boolean {
  return /\bpedro\b/i.test(name);
}

/** Only real, identified positions: no invented canonical holdings or BTC proxies for accounts. */
function projectionPositions(snapshot?: MonthlySnapshot) {
  return (snapshot?.investments ?? []).filter(inv => !isExcluded(inv.name)).flatMap<Pick<Position, "symbol" | "currency" | "currentPrice" | "currentValue" | "currentValueBRL" | "fxRate" | "name">>(inv => {
    if (inv.positions?.length) return inv.positions;
    if (inv.linkedAsset?.symbol && inferIncomeType(inv.name, inv.incomeType, inv.currency) === "variable") {
      const fx = inv.currency === "USD" ? FALLBACK_USD_BRL : 1;
      return [{ symbol: inv.linkedAsset.symbol, currency: inv.currency ?? "BRL", currentPrice: inv.currentPrice,
        currentValue: inv.value, currentValueBRL: inv.valueBRL ?? inv.value * fx, fxRate: fx }];
    }
    return [];
  }).filter(p => {
    const symbol = normalizePeakSymbol(p.symbol ?? "");
    return symbol && !["USDT", "USDC", "BRL", "USD"].includes(symbol) && !isExcluded(p.name ?? "");
  });
}

export function getPeakProjectionSymbols(snapshot?: MonthlySnapshot): string[] {
  return [...new Set(projectionPositions(snapshot).map(p => normalizePeakSymbol(p.symbol)))].sort();
}

export function calculateVariablePeakProjection(
  allSnapshots: MonthlySnapshot[],
  apiPeaksMap: Record<string, ApiPeakQuote> = {}
): PeakProjectionResult {
  const snapshot = allSnapshots?.[allSnapshots.length - 1];
  if (!snapshot) return { projectedTotalAtPeak: 0, totalVariablePeakGap: 0, projectedGainPct: 0, assetDetails: [] };

  const quotes = Object.fromEntries(Object.entries(apiPeaksMap).map(([symbol, quote]) => [normalizePeakSymbol(symbol), quote]));
  const details = new Map<string, VariableAssetPeakDetail>();
  for (const position of projectionPositions(snapshot)) {
    const symbol = normalizePeakSymbol(position.symbol);
    const fx = position.fxRate || (position.currency === "USD" ? FALLBACK_USD_BRL : 1);
    const current = position.currentValueBRL ?? position.currentValue * fx;
    if (!Number.isFinite(current) || current <= 0) continue;
    const quote = quotes[symbol];
    // ABTC11 can use its saved unit price if the live quote is unavailable.
    const price = quote?.currentPrice ?? (symbol === "ABTC11" ? position.currentPrice : undefined);
    const peakPrice = symbol === "ABTC11" ? ABTC11_HIGHEST_CLOSE : quote?.peakPrice;
    const quoteAvailable = Number.isFinite(price) && price > 0 && Number.isFinite(peakPrice) && peakPrice > 0;
    const ratio = quoteAvailable ? Math.max(1, peakPrice / price) : 1;
    const peak = current * ratio;
    const previous = details.get(symbol);
    details.set(symbol, { name: symbol, current: (previous?.current ?? 0) + current,
      peak: (previous?.peak ?? 0) + peak, gap: (previous?.gap ?? 0) + peak - current,
      quoteAvailable: (previous?.quoteAvailable ?? true) && quoteAvailable });
  }
  const assetDetails = [...details.values()].sort((a, b) => b.gap - a.gap || b.current - a.current);
  const totalVariablePeakGap = assetDetails.reduce((sum, asset) => sum + asset.gap, 0);
  return { projectedTotalAtPeak: snapshot.total + totalVariablePeakGap, totalVariablePeakGap,
    projectedGainPct: snapshot.total > 0 ? totalVariablePeakGap / snapshot.total * 100 : 0, assetDetails };
}

/**
 * Calculates portfolio annualized return (CAGR) based on active window (Jan 2024 to present/snapshot date)
 */
export function calculateActivePortfolioCAGR(
  finalValue: number,
  appliedValue: number,
  startDateStr = "2024-01-01",
  endDateStr?: string
): number {
  if (!appliedValue || appliedValue <= 0 || !finalValue || finalValue <= 0) return 0;

  const startDate = new Date(startDateStr);
  const endDate = endDateStr ? new Date(endDateStr) : new Date();

  const diffDays = Math.max(1, (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
  const years = diffDays / 365.25;

  if (years <= 0) return 0;

  const cagr = Math.pow(finalValue / appliedValue, 1 / years) - 1;
  return cagr * 100;
}
