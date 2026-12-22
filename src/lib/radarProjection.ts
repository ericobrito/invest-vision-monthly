import type { RadarStock } from "@/hooks/useRadarData";

/** Reprices each BRL holding at its ATH, keeping the same currency conversion. */
export function sumPortfolioAthProjection(stocks: readonly Pick<RadarStock, "userValueBRL" | "currentPrice" | "ath">[]) {
  let totalBRL = 0;
  let count = 0;

  for (const stock of stocks) {
    const { userValueBRL, currentPrice, ath } = stock;
    if (userValueBRL == null || !Number.isFinite(userValueBRL) || userValueBRL < 0 ||
        !Number.isFinite(currentPrice) || currentPrice <= 0 || !Number.isFinite(ath) || ath <= 0) continue;

    const projectedBRL = userValueBRL * (ath / currentPrice);
    if (!Number.isFinite(projectedBRL)) continue;
    totalBRL += projectedBRL;
    count += 1;
  }

  return { totalBRL, count };
}