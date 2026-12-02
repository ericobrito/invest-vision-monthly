import { describe, expect, it } from "vitest";
import { CryptoOrdersBridgeService } from "@/services/CryptoOrdersBridgeService";
import type { ConsolidatedOrder } from "@/features/transactionsConsolidator/types";

const purchase: ConsolidatedOrder = {
  id: "bridge-regression", dateTime: "2026-12-02T12:00:00Z", orderType: "BUY",
  ticker: "ETH", assetName: "Ethereum", category: "crypto", broker: "Mercado Bitcoin",
  quantity: 1, unitPriceBRL: 1000, fxRate: 5, grossValueBRL: 1000,
  feeBRL: 0, netValueBRL: 1000, weightedAvgPriceAfterBRL: 1000,
  source: "API_MERCADO_BITCOIN",
};

describe("crypto order bridge", () => {
  it("keeps purchase values and exchange source through a round trip", () => {
    const trade = CryptoOrdersBridgeService.orderToTrade(purchase);
    expect(trade.side).toBe("BUY");
    expect(trade.price).toBe(200);
    expect(trade.source).toBe("API");
    const result = CryptoOrdersBridgeService.tradeToOrder(trade, 5);
    expect(result.source).toBe("API_MERCADO_BITCOIN");
    expect(result.grossValueBRL).toBe(1000);
  });

  it("does not turn non-trading events into crypto purchases or sales", () => {
    expect(() => CryptoOrdersBridgeService.orderToTrade({ ...purchase, orderType: "DIVIDEND" })).toThrow();
    expect(() => CryptoOrdersBridgeService.orderToTrade({ ...purchase, orderType: "TRANSFER" })).toThrow();
  });
});