import { supabase } from "@/integrations/supabase/client";
import { cryptoAccountingEngine } from "@/features/cryptoAccounting/cryptoAccountingEngine";
import { ordersConsolidatorEngine } from "@/features/transactionsConsolidator/ordersEngine";
import { FALLBACK_USD_BRL } from "@/config/marketDefaults";
import { MarketDataService } from "@/services/MarketDataService";
import { toast } from "sonner";

export interface SyncedExchangeTrade {
  id: string;
  broker: string;
  ticker: string;
  symbol: string;
  dateTime: string;
  orderType: "BUY" | "SELL";
  quantity: number;
  unitPriceUSD: number;
  grossValueUSD: number;
  feeUSD: number;
  feeAsset?: string;
  fxRate?: number;
  source: string;
  notes?: string;
}

export interface CustodyDiscrepancy {
  broker: string;
  provider: string;
  ticker: string;
  liveQuantity: number;
  ledgerQuantity: number;
  deltaQuantity: number;
  liveValueBRL: number;
  lastSync: string | null;
  isStablecoin: boolean;
}

export interface ExchangeSyncResult {
  success: boolean;
  count: number;
  newTradesCount: number;
  trades: SyncedExchangeTrade[];
  backendOutdated?: boolean;
  discrepancies: CustodyDiscrepancy[];
  errorMessage?: string;
}

const STABLECOINS = new Set(["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "USD", "BRL"]);

function normalizeBrokerName(provider: string): string {
  const p = (provider || "").toLowerCase();
  if (p.includes("binance")) return "Binance";
  if (p.includes("coinbase")) return "Coinbase";
  if (p.includes("bybit")) return "Bybit";
  if (p.includes("mercado")) return "Mercado Bitcoin";
  if (p.includes("kraken")) return "Kraken";
  return provider;
}

export class ExchangeOrdersSyncService {
  private static inFlightSync: Promise<ExchangeSyncResult> | null = null;
  private static lastSyncDiagnostics: {
    backendOutdated: boolean;
    discrepancies: CustodyDiscrepancy[];
    checkedAt: string | null;
  } = {
    backendOutdated: false,
    discrepancies: [],
    checkedAt: null,
  };

  public static getLastDiagnostics() {
    return this.lastSyncDiagnostics;
  }

  /**
   * Fetches live custody balances from Supabase Edge Function (`action: "list"`)
   * and compares them with the consolidated orders ledger by broker + ticker.
   */
  public static async reconcileWithLiveCustody(): Promise<CustodyDiscrepancy[]> {
    try {
      const { data, error } = await supabase.functions.invoke("variable-assets", {
        body: { action: "list" },
      });
      if (error || !Array.isArray(data?.positions)) {
        return [];
      }

      const positions = data.positions as Array<{
        ticker: string;
        quantity: number;
        current_value: number;
        provider?: string;
        broker?: string;
        last_sync?: string;
      }>;

      // Aggregate ledger net quantities per broker + ticker from ordersConsolidatorEngine
      const ledgerQtyMap = new Map<string, number>();
      for (const order of ordersConsolidatorEngine.getOrders()) {
        if (order.category !== "crypto") continue;
        const brokerKey = normalizeBrokerName(order.broker).toLowerCase();
        const tickerKey = (order.ticker || "").toUpperCase();
        const key = `${brokerKey}::${tickerKey}`;
        const prev = ledgerQtyMap.get(key) ?? 0;
        if (order.orderType === "BUY") {
          ledgerQtyMap.set(key, prev + order.quantity);
        } else if (order.orderType === "SELL") {
          ledgerQtyMap.set(key, Math.max(0, prev - order.quantity));
        }
      }

      // Aggregate live positions per provider + ticker (excluding tiny BRL dust)
      const liveMap = new Map<string, {
        broker: string;
        provider: string;
        ticker: string;
        liveQuantity: number;
        liveValueBRL: number;
        lastSync: string | null;
      }>();

      for (const pos of positions) {
        const ticker = (pos.ticker || "").toUpperCase();
        if (!ticker || ticker === "BRL") continue;
        const provider = (pos.provider || pos.broker || "binance").toLowerCase();
        const broker = normalizeBrokerName(provider);
        const key = `${broker.toLowerCase()}::${ticker}`;
        const prev = liveMap.get(key);
        const qty = Number(pos.quantity) || 0;
        const valBRL = Number(pos.current_value) || 0;
        if (qty <= 0) continue;

        if (prev) {
          prev.liveQuantity += qty;
          prev.liveValueBRL += valBRL;
        } else {
          liveMap.set(key, {
            broker,
            provider,
            ticker,
            liveQuantity: qty,
            liveValueBRL: valBRL,
            lastSync: pos.last_sync || null,
          });
        }
      }

      const discrepancies: CustodyDiscrepancy[] = [];
      for (const [key, live] of liveMap.entries()) {
        const ledgerQty = ledgerQtyMap.get(key) ?? 0;
        const delta = Number((live.liveQuantity - ledgerQty).toFixed(8));
        if (Math.abs(delta) > 0.00001) {
          discrepancies.push({
            broker: live.broker,
            provider: live.provider,
            ticker: live.ticker,
            liveQuantity: Number(live.liveQuantity.toFixed(8)),
            ledgerQuantity: Number(ledgerQty.toFixed(8)),
            deltaQuantity: delta,
            liveValueBRL: Number(live.liveValueBRL.toFixed(2)),
            lastSync: live.lastSync,
            isStablecoin: STABLECOINS.has(live.ticker),
          });
        }
      }

      this.lastSyncDiagnostics = {
        ...this.lastSyncDiagnostics,
        discrepancies,
        checkedAt: new Date().toISOString(),
      };

      return discrepancies;
    } catch (e) {
      console.warn("[ExchangeOrdersSyncService] Custody reconciliation warning:", e);
      return [];
    }
  }

  /**
   * Syncs all trade histories and executed orders from connected exchange APIs
   * (Binance Spot + Convert + Fiat + Auto-Invest, Coinbase, etc.) into the
   * Tax Ledger and Orders Consolidator, then reconciles against live custody.
   */
  public static async syncAllTrades(options?: { silent?: boolean }): Promise<ExchangeSyncResult> {
    if (this.inFlightSync) {
      return await this.inFlightSync;
    }

    this.inFlightSync = this.executeSyncAllTrades(options);
    try {
      return await this.inFlightSync;
    } finally {
      this.inFlightSync = null;
    }
  }

  private static async executeSyncAllTrades(options?: { silent?: boolean }): Promise<ExchangeSyncResult> {
    try {
      console.log("[ExchangeOrdersSyncService] Triggering online exchange trades sync...");

      let rawTrades: SyncedExchangeTrade[] = [];
      let backendOutdated = false;
      let syncErrorMsg: string | undefined;

      try {
        const { data, error } = await supabase.functions.invoke("variable-assets", {
          body: { action: "sync_trades" },
        });
        if (error) {
          syncErrorMsg = error.message;
          console.warn("[ExchangeOrdersSyncService] Edge function sync_trades error:", error);
        } else if (Array.isArray(data?.trades)) {
          rawTrades = data.trades as SyncedExchangeTrade[];
        } else {
          // Deployed Edge Function returned { success: true } without `trades`
          backendOutdated = true;
          console.warn(
            "[ExchangeOrdersSyncService] Deployed Edge Function `variable-assets` did not return `trades` (action `sync_trades` not yet deployed in Supabase).",
          );
        }
      } catch (err) {
        syncErrorMsg = err instanceof Error ? err.message : String(err);
        console.warn("[ExchangeOrdersSyncService] Edge function sync_trades notice:", err);
      }

      // Live USD/BRL rate for accurate BRL conversions
      let liveUsdBrl = FALLBACK_USD_BRL;
      try {
        const fetchedFx = await MarketDataService.getUsdBrl();
        if (Number.isFinite(fetchedFx) && fetchedFx > 0) {
          liveUsdBrl = fetchedFx;
        }
      } catch {
        // fallback already set
      }
      cryptoAccountingEngine.setFxRate(liveUsdBrl);
      ordersConsolidatorEngine.setLiveUsdBrl(liveUsdBrl);

      // Respect user deletions
      const deletedOrderIds = new Set<string>();
      const deletedTradeIds = new Set<string>();
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          const rawO = JSON.parse(localStorage.getItem("invest_vision_deleted_order_ids") || "[]");
          if (Array.isArray(rawO)) rawO.forEach((id: string) => deletedOrderIds.add(id));
          const rawT = JSON.parse(localStorage.getItem("invest_vision_deleted_trade_ids") || "[]");
          if (Array.isArray(rawT)) rawT.forEach((id: string) => deletedTradeIds.add(id));
        }
      } catch {
        // ignore storage parse error
      }

      let newTradesCount = 0;

      // Deduplicate pre-API November 2026 placeholder orders once Binance API returns the real Nov 17 executions
      const rawTradeIds = new Set(rawTrades.map((t) => t.id));
      if (rawTradeIds.has("bin_trade_6872597348")) {
        cryptoAccountingEngine.deleteTrade("ord_bin_btc_2026_11_16");
        ordersConsolidatorEngine.deleteOrder("ord_bin_btc_2026_11_16");
      }
      if (rawTradeIds.has("bin_trade_4517119793") || rawTradeIds.has("bin_trade_4517119794")) {
        cryptoAccountingEngine.deleteTrade("ord_bin_eth_2026_11_16");
        ordersConsolidatorEngine.deleteOrder("ord_bin_eth_2026_11_16");
      }

      // 1. Ingest into Crypto Accounting Engine (GCAP / IRPF Tax Ledger)
      const existingCryptoTrades = new Set(cryptoAccountingEngine.getTrades().map((t) => t.id));
      for (const t of rawTrades) {
        if (!existingCryptoTrades.has(t.id) && !deletedTradeIds.has(t.id)) {
          const fx = t.fxRate && t.fxRate > 0 ? t.fxRate : liveUsdBrl;
          cryptoAccountingEngine.addTrade({
            id: t.id,
            broker: t.broker || "Binance",
            dateTime: t.dateTime,
            asset: t.ticker.toUpperCase(),
            quantity: t.quantity,
            side: t.orderType,
            price: t.unitPriceUSD,
            grossValue: t.grossValueUSD,
            fee: t.feeUSD,
            feeAsset: t.feeAsset || "USD",
            netValue: t.orderType === "BUY" ? t.grossValueUSD + t.feeUSD : t.grossValueUSD - t.feeUSD,
            quoteCurrency: "USD",
            fxRateBRL: fx,
            transactionType: t.source?.includes("CONVERT") ? "CONVERSION" : "SPOT",
            country: t.broker.toLowerCase().includes("mercado") ? "BR" : "KY",
            source: "API",
            notes: t.notes || `Sincronização online ${t.broker}`,
          });
          newTradesCount++;
        }
      }

      // 2. Ingest into Orders Consolidator Engine (Average Price Ledger)
      const existingConsolidatedOrders = new Set(ordersConsolidatorEngine.getOrders().map((o) => o.id));
      for (const t of rawTrades) {
        if (!existingConsolidatedOrders.has(t.id) && !deletedOrderIds.has(t.id)) {
          const fx = t.fxRate && t.fxRate > 0 ? t.fxRate : liveUsdBrl;
          const grossBRL = Number((t.grossValueUSD * fx).toFixed(2));
          const feeBRL = Number((t.feeUSD * fx).toFixed(2));
          const netUSD = t.orderType === "BUY" ? t.grossValueUSD + t.feeUSD : t.grossValueUSD - t.feeUSD;
          const netBRL = t.orderType === "BUY" ? grossBRL + feeBRL : grossBRL - feeBRL;
          const bLow = (t.broker || "").toLowerCase();
          const orderSource = bLow.includes("coinbase")
            ? "API_COINBASE"
            : bLow.includes("bybit")
            ? "API_BYBIT"
            : bLow.includes("mercado")
            ? "API_MERCADO_BITCOIN"
            : "API_BINANCE";

          ordersConsolidatorEngine.addOrder({
            id: t.id,
            dateTime: t.dateTime,
            orderType: t.orderType,
            ticker: t.ticker.toUpperCase(),
            assetName: t.ticker.toUpperCase(),
            category: "crypto",
            broker: t.broker || "Binance",
            quantity: t.quantity,
            unitPriceUSD: t.unitPriceUSD,
            unitPriceBRL: Number((t.unitPriceUSD * fx).toFixed(2)),
            fxRate: fx,
            grossValueUSD: t.grossValueUSD,
            grossValueBRL: grossBRL,
            feeUSD: t.feeUSD,
            feeBRL: feeBRL,
            netValueUSD: Number(netUSD.toFixed(2)),
            netValueBRL: Number(netBRL.toFixed(2)),
            weightedAvgPriceAfterBRL: Number((t.unitPriceUSD * fx).toFixed(4)),
            source: orderSource,
            notes: t.notes || `Sincronização automática ${t.broker}`,
          });
        }
      }

      // 3. Reconcile against real-time exchange custody balances (`va_positions`)
      const discrepancies = await this.reconcileWithLiveCustody();
      this.lastSyncDiagnostics = {
        backendOutdated,
        discrepancies,
        checkedAt: new Date().toISOString(),
      };

      // Dispatch global window event so any open dashboard updates instantly
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("exchange_orders_synced", {
            detail: { count: rawTrades.length, newTradesCount, backendOutdated, discrepancies },
          }),
        );
      }

      const cryptoDiscrepancies = discrepancies.filter((d) => !d.isStablecoin);

      if (!options?.silent) {
        if (backendOutdated) {
          toast.warning(
            cryptoDiscrepancies.length > 0
              ? `Saldo ao vivo atualizado, mas a função 'sync_trades' no Supabase ainda não foi republicada — ${cryptoDiscrepancies.length} divergência(s) de custódia detectada(s).`
              : "A função 'sync_trades' no Supabase ainda precisa ser republicada para extrair ordens automáticas da Binance.",
            { duration: 7000 },
          );
        } else if (newTradesCount > 0) {
          toast.success(`${newTradesCount} nova(s) ordem(ns) sincronizada(s) com sucesso das APIs das corretoras!`);
        } else if (rawTrades.length > 0) {
          toast.info(`${rawTrades.length} ordens de corretoras verificadas e atualizadas.`);
        } else {
          toast.info("Sincronização concluída. Nenhuma ordem nova encontrada nas corretoras.");
        }
      }

      return {
        success: !backendOutdated && !syncErrorMsg,
        count: rawTrades.length,
        newTradesCount,
        trades: rawTrades,
        backendOutdated,
        discrepancies,
        errorMessage: syncErrorMsg,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[ExchangeOrdersSyncService] Unexpected error during sync:", e);
      if (!options?.silent) {
        toast.error("Erro inesperado ao sincronizar ordens das corretoras.");
      }
      return {
        success: false,
        count: 0,
        newTradesCount: 0,
        trades: [],
        discrepancies: this.lastSyncDiagnostics.discrepancies,
        errorMessage: msg,
      };
    }
  }
}
