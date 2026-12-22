import { useQuery } from "@tanstack/react-query";
import type { MonthlySnapshot } from "@/data/investments";
import { MarketDataService } from "@/services/MarketDataService";
import { calculateVariablePeakProjection, getPeakProjectionSymbols } from "@/utils/portfolioProjections";

/** Shared quote inputs keep the home and action-plan projections consistent. */
export function usePeakProjection(snapshots: MonthlySnapshot[]) {
  const symbols = getPeakProjectionSymbols(snapshots[snapshots.length - 1]);
  const query = useQuery({
    queryKey: ["portfolio-peak-quotes", symbols],
    queryFn: () => MarketDataService.getPeakQuotes(symbols),
    enabled: symbols.length > 0,
    staleTime: 5 * 60 * 1000,
  });
  return {
    projection: calculateVariablePeakProjection(snapshots, query.data),
    isLoading: symbols.length > 0 && query.isPending,
    error: query.error,
  };
}
