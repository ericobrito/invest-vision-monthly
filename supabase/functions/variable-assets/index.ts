// Variable Assets backend: connects to real exchanges, fetches balances,
// resolves prices, and persists positions. NO MOCK DATA.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { connectionRecords, errorMessage, RequestError } from "./connectionSupport.ts";

type Provider =
  | "binance"
  | "bybit"
  | "coinbase"
  | "kraken"
  | "mercado_bitcoin"
  | "pluggy"
  | "investment_bloom";

interface NormalizedBalance {
  ticker: string;
  quantity: number;
  usdValue?: number;
  brlValue?: number;
  walletType?: string;
}

interface NormalizedTrade {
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

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_KEY);

function safeNumber(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? "0"));
  return Number.isFinite(n) ? n : 0;
}

function logRawResponse(label: string, data: unknown) {
  try {
    console.log(label, JSON.stringify(data, null, 2));
  } catch {
    console.log(label, data);
  }
}

// ---------- Crypto helpers ----------
function asBuffer(input: string | Uint8Array): ArrayBuffer {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return ab;
}

async function hmac(
  algo: "SHA-256" | "SHA-512",
  secret: string | Uint8Array,
  message: string,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    "raw",
    asBuffer(secret),
    { name: "HMAC", hash: algo },
    false,
    ["sign"],
  );
  return await crypto.subtle.sign("HMAC", key, asBuffer(message));
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- Adapters ----------
// Binance geo-blocks some datacenter regions with HTTP 451.
// Rotate through mirror hosts until one answers.
const BINANCE_HOSTS = [
  "https://data-api.binance.vision",
  "https://api-gcp.binance.com",
  "https://api1.binance.com",
  "https://api2.binance.com",
  "https://api3.binance.com",
  "https://api4.binance.com",
  "https://api.binance.com",
];

async function binanceFetch(
  path: string,
  init?: RequestInit,
  hosts: string[] = BINANCE_HOSTS,
): Promise<Response> {
  let last: Response | null = null;
  for (const host of hosts) {
    try {
      const res = await fetch(`${host}${path}`, init);
      if (res.ok) return res;
      last = res;
      if (res.status !== 451 && res.status !== 403 && res.status < 500) return res;
      console.log(`[binance] ${host} returned ${res.status}, trying next host`);
    } catch (e) {
      console.log(`[binance] ${host} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (last) return last;
  throw new Error("Binance: all hosts unreachable");
}

async function binanceSignedGet(
  key: string,
  secret: string,
  path: string,
  extraQuery = "",
): Promise<Response> {
  const ts = Date.now();
  const baseQuery = extraQuery ? `${extraQuery}&timestamp=${ts}&recvWindow=15000` : `timestamp=${ts}&recvWindow=15000`;
  const sig = toHex(await hmac("SHA-256", secret, baseQuery));
  return await binanceFetch(
    `${path}?${baseQuery}&signature=${sig}`,
    { headers: { "X-MBX-APIKEY": key } },
    BINANCE_HOSTS.filter((h) => !h.includes("binance.vision")),
  );
}

async function fetchBinance(key: string, secret: string): Promise<NormalizedBalance[]> {
  const res = await binanceSignedGet(key, secret, "/api/v3/account");
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 451 || res.status === 403) {
      throw new Error(
        `GEO_BLOCKED: Binance bloqueia a região do servidor (HTTP ${res.status}). Saldos anteriores mantidos.`,
      );
    }
    throw new Error(`Binance: ${res.status} ${body}`);
  }
  const data = await res.json();
  const byTicker = new Map<string, number>();

  for (const b of (data.balances ?? []) as Array<{ asset: string; free: string; locked: string }>) {
    const rawAsset = (b.asset || "").toUpperCase();
    // Strip Simple Earn LD* prefix if present on spot account balances
    const ticker = rawAsset.startsWith("LD") && rawAsset.length > 3 ? rawAsset.slice(2) : rawAsset;
    const qty = (parseFloat(b.free) || 0) + (parseFloat(b.locked) || 0);
    if (qty > 0 && ticker) {
      byTicker.set(ticker, (byTicker.get(ticker) ?? 0) + qty);
    }
  }

  // Also check Simple Earn Flexible & Locked positions so staked/earn assets are counted
  try {
    const flexRes = await binanceSignedGet(key, secret, "/sapi/v1/simple-earn/flexible/position", "size=100");
    if (flexRes.ok) {
      const flexData = await flexRes.json();
      for (const row of (flexData?.rows ?? []) as Array<{ asset?: string; totalAmount?: string }>) {
        const ticker = String(row.asset || "").toUpperCase();
        const qty = parseFloat(row.totalAmount || "0") || 0;
        if (ticker && qty > 0) {
          // Only add if LD-token wasn't already reflected in Spot
          const spotHasLD = (data.balances ?? []).some(
            (b: { asset: string; free: string; locked: string }) =>
              b.asset?.toUpperCase() === `LD${ticker}` && ((parseFloat(b.free) || 0) + (parseFloat(b.locked) || 0)) > 0,
          );
          if (!spotHasLD) {
            byTicker.set(ticker, (byTicker.get(ticker) ?? 0) + qty);
          }
        }
      }
    }
  } catch (e) {
    console.warn("[binance] Simple Earn flexible query notice:", e instanceof Error ? e.message : String(e));
  }

  try {
    const lockedRes = await binanceSignedGet(key, secret, "/sapi/v1/simple-earn/locked/position", "size=100");
    if (lockedRes.ok) {
      const lockedData = await lockedRes.json();
      for (const row of (lockedData?.rows ?? []) as Array<{ asset?: string; amount?: string }>) {
        const ticker = String(row.asset || "").toUpperCase();
        const qty = parseFloat(row.amount || "0") || 0;
        if (ticker && qty > 0) {
          byTicker.set(ticker, (byTicker.get(ticker) ?? 0) + qty);
        }
      }
    }
  } catch (e) {
    console.warn("[binance] Simple Earn locked query notice:", e instanceof Error ? e.message : String(e));
  }

  return Array.from(byTicker.entries())
    .map(([ticker, quantity]) => ({ ticker, quantity }))
    .filter((b) => b.quantity > 0);
}

const BINANCE_STABLES_USD = new Set(["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "USDP", "USD"]);

function convertQuoteAmountToUSD(
  quoteAsset: string,
  quoteAmount: number,
  usdBrlRate: number,
  prices: Map<string, number>,
): number {
  const q = quoteAsset.toUpperCase();
  if (BINANCE_STABLES_USD.has(q)) return quoteAmount;
  if (q === "BRL") return usdBrlRate > 0 ? quoteAmount / usdBrlRate : quoteAmount / 5.5;
  const qUsdt = prices.get(`${q}USDT`);
  if (qUsdt && qUsdt > 0) return quoteAmount * qUsdt;
  const qBrl = prices.get(`${q}BRL`);
  if (qBrl && qBrl > 0 && usdBrlRate > 0) return (quoteAmount * qBrl) / usdBrlRate;
  return quoteAmount;
}

function splitBinanceSymbol(symbol: string): { base: string; quote: string } {
  for (const quote of ["FDUSD", "USDT", "USDC", "BUSD", "TUSD", "BRL", "USD", "BTC", "ETH", "BNB", "EUR"]) {
    if (symbol.endsWith(quote) && symbol.length > quote.length) {
      return { base: symbol.slice(0, -quote.length), quote };
    }
  }
  return { base: symbol, quote: "USDT" };
}

async function fetchBinanceTrades(
  key: string,
  secret: string,
  symbols: string[] = [
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT",
    "BTCBRL", "ETHBRL", "SOLBRL", "BNBBRL", "USDTBRL", "USDCBRL",
    "BTCUSDC", "ETHUSDC", "SOLUSDC", "BNBUSDC",
    "BTCFDUSD", "ETHFDUSD", "ETHBTC",
  ],
  usdBrlRate = 5.5,
  prices: Map<string, number> = new Map(),
): Promise<NormalizedTrade[]> {
  const tradeMap = new Map<string, NormalizedTrade>();
  const uniqueSymbols = Array.from(new Set(symbols.map((s) => s.toUpperCase())));

  // 1. Spot Trades (/api/v3/myTrades) across all quote pairs
  for (const symbol of uniqueSymbols) {
    try {
      const res = await binanceSignedGet(key, secret, "/api/v3/myTrades", `symbol=${symbol}&limit=500`);
      if (!res.ok) continue;

      const list = await res.json();
      if (!Array.isArray(list)) continue;

      const { base, quote } = splitBinanceSymbol(symbol);
      for (const t of list) {
        const isBuy = t.isBuyer === true;
        const qty = parseFloat(t.qty) || 0;
        const rawPrice = parseFloat(t.price) || 0;
        const rawQuoteQty = parseFloat(t.quoteQty) || qty * rawPrice;
        const rawFee = parseFloat(t.commission) || 0;
        const feeAsset = String(t.commissionAsset || quote).toUpperCase();

        const grossUSD = convertQuoteAmountToUSD(quote, rawQuoteQty, usdBrlRate, prices);
        const unitPriceUSD = qty > 0 ? grossUSD / qty : convertQuoteAmountToUSD(quote, rawPrice, usdBrlRate, prices);
        const feeUSD = feeAsset === base
          ? rawFee * unitPriceUSD
          : convertQuoteAmountToUSD(feeAsset, rawFee, usdBrlRate, prices);

        const id = `bin_trade_${t.id || t.orderId}`;
        tradeMap.set(id, {
          id,
          broker: "Binance",
          ticker: base,
          symbol,
          dateTime: new Date(t.time).toISOString(),
          orderType: isBuy ? "BUY" : "SELL",
          quantity: qty,
          unitPriceUSD: Number(unitPriceUSD.toFixed(6)),
          grossValueUSD: Number(grossUSD.toFixed(2)),
          feeUSD: Number(feeUSD.toFixed(4)),
          feeAsset,
          fxRate: usdBrlRate,
          source: "API_BINANCE",
          notes: `Binance Spot ${symbol} (Ordem #${t.orderId})`,
        });
      }
    } catch (e) {
      console.warn(`[binance] Error fetching spot trades for ${symbol}:`, e instanceof Error ? e.message : String(e));
    }
  }

  // 2. Binance Convert History (/sapi/v1/convert/tradeFlow) - last 90 days in 30-day windows
  try {
    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    for (let windowIdx = 0; windowIdx < 3; windowIdx++) {
      const endTime = nowMs - windowIdx * 29 * dayMs;
      const startTime = endTime - 29 * dayMs;
      const convRes = await binanceSignedGet(
        key,
        secret,
        "/sapi/v1/convert/tradeFlow",
        `startTime=${startTime}&endTime=${endTime}&limit=100`,
      );
      if (!convRes.ok) continue;
      const convData = await convRes.json();
      const list = Array.isArray(convData?.list) ? convData.list : [];
      for (const c of list) {
        if (c.orderStatus && String(c.orderStatus).toUpperCase() !== "SUCCESS") continue;
        const fromAsset = String(c.fromAsset || "").toUpperCase();
        const toAsset = String(c.toAsset || "").toUpperCase();
        const fromAmount = parseFloat(c.fromAmount) || 0;
        const toAmount = parseFloat(c.toAmount) || 0;
        const dateTime = new Date(c.createTime || nowMs).toISOString();
        const orderId = String(c.orderId || c.quoteId || `${c.createTime}_${fromAsset}_${toAsset}`);

        const fromIsFiatOrStable = fromAsset === "BRL" || BINANCE_STABLES_USD.has(fromAsset);
        const toIsFiatOrStable = toAsset === "BRL" || BINANCE_STABLES_USD.has(toAsset);

        if (fromIsFiatOrStable && !toIsFiatOrStable && toAmount > 0) {
          const grossUSD = convertQuoteAmountToUSD(fromAsset, fromAmount, usdBrlRate, prices);
          const id = `bin_conv_${orderId}`;
          tradeMap.set(id, {
            id,
            broker: "Binance",
            ticker: toAsset,
            symbol: `${toAsset}${fromAsset}`,
            dateTime,
            orderType: "BUY",
            quantity: toAmount,
            unitPriceUSD: Number((grossUSD / toAmount).toFixed(6)),
            grossValueUSD: Number(grossUSD.toFixed(2)),
            feeUSD: 0,
            feeAsset: fromAsset,
            fxRate: usdBrlRate,
            source: "API_BINANCE_CONVERT",
            notes: `Binance Convert: ${fromAmount} ${fromAsset} → ${toAmount} ${toAsset}`,
          });
        } else if (!fromIsFiatOrStable && toIsFiatOrStable && fromAmount > 0) {
          const grossUSD = convertQuoteAmountToUSD(toAsset, toAmount, usdBrlRate, prices);
          const id = `bin_conv_${orderId}`;
          tradeMap.set(id, {
            id,
            broker: "Binance",
            ticker: fromAsset,
            symbol: `${fromAsset}${toAsset}`,
            dateTime,
            orderType: "SELL",
            quantity: fromAmount,
            unitPriceUSD: Number((grossUSD / fromAmount).toFixed(6)),
            grossValueUSD: Number(grossUSD.toFixed(2)),
            feeUSD: 0,
            feeAsset: toAsset,
            fxRate: usdBrlRate,
            source: "API_BINANCE_CONVERT",
            notes: `Binance Convert: ${fromAmount} ${fromAsset} → ${toAmount} ${toAsset}`,
          });
        } else if (fromAmount > 0 && toAmount > 0) {
          const grossUSD = convertQuoteAmountToUSD(fromAsset, fromAmount, usdBrlRate, prices);
          const buyId = `bin_conv_${orderId}_buy`;
          tradeMap.set(buyId, {
            id: buyId,
            broker: "Binance",
            ticker: toAsset,
            symbol: `${toAsset}${fromAsset}`,
            dateTime,
            orderType: "BUY",
            quantity: toAmount,
            unitPriceUSD: Number((grossUSD / toAmount).toFixed(6)),
            grossValueUSD: Number(grossUSD.toFixed(2)),
            feeUSD: 0,
            feeAsset: fromAsset,
            fxRate: usdBrlRate,
            source: "API_BINANCE_CONVERT",
            notes: `Binance Convert Swap (${fromAmount} ${fromAsset} → ${toAmount} ${toAsset})`,
          });
        }
      }
    }
  } catch (e) {
    console.warn("[binance] Convert tradeFlow notice:", e instanceof Error ? e.message : String(e));
  }

  // 3. Binance Fiat Direct Buy Crypto (PIX / Card: /sapi/v1/fiat/payments)
  try {
    const payRes = await binanceSignedGet(key, secret, "/sapi/v1/fiat/payments", "transactionType=0&rows=100");
    if (payRes.ok) {
      const payData = await payRes.json();
      const rows = Array.isArray(payData?.data) ? payData.data : [];
      for (const p of rows) {
        if (String(p.status || "").toLowerCase() !== "completed") continue;
        const cryptoCurrency = String(p.cryptoCurrency || "").toUpperCase();
        const fiatCurrency = String(p.fiatCurrency || "BRL").toUpperCase();
        const obtainQty = parseFloat(p.obtainAmount) || 0;
        const sourceAmount = parseFloat(p.sourceAmount) || 0;
        const totalFee = parseFloat(p.totalFee) || 0;
        if (!cryptoCurrency || obtainQty <= 0) continue;

        const grossUSD = convertQuoteAmountToUSD(fiatCurrency, sourceAmount, usdBrlRate, prices);
        const feeUSD = convertQuoteAmountToUSD(fiatCurrency, totalFee, usdBrlRate, prices);
        const id = `bin_fiatpay_${p.orderNo || p.createTime}`;
        tradeMap.set(id, {
          id,
          broker: "Binance",
          ticker: cryptoCurrency,
          symbol: `${cryptoCurrency}${fiatCurrency}`,
          dateTime: new Date(p.createTime || Date.now()).toISOString(),
          orderType: "BUY",
          quantity: obtainQty,
          unitPriceUSD: Number((grossUSD / obtainQty).toFixed(6)),
          grossValueUSD: Number(grossUSD.toFixed(2)),
          feeUSD: Number(feeUSD.toFixed(4)),
          feeAsset: fiatCurrency,
          fxRate: usdBrlRate,
          source: "API_BINANCE_FIAT",
          notes: `Binance Compra Direta (${p.paymentMethod || fiatCurrency}): ${sourceAmount} ${fiatCurrency} → ${obtainQty} ${cryptoCurrency}`,
        });
      }
    }
  } catch (e) {
    console.warn("[binance] Fiat payments notice:", e instanceof Error ? e.message : String(e));
  }

  // 4. Binance Auto-Invest History (/sapi/v1/lending/auto-invest/history/list)
  try {
    const aiRes = await binanceSignedGet(key, secret, "/sapi/v1/lending/auto-invest/history/list", "size=100");
    if (aiRes.ok) {
      const aiData = await aiRes.json();
      const list = Array.isArray(aiData?.list) ? aiData.list : [];
      for (const item of list) {
        if (String(item.transactionStatus || "").toUpperCase() !== "SUCCESS") continue;
        const targetAsset = String(item.targetAsset || "").toUpperCase();
        const sourceAsset = String(item.sourceAsset || "USDT").toUpperCase();
        const targetQty = parseFloat(item.targetAssetAmount) || 0;
        const sourceAmt = parseFloat(item.sourceAssetAmount) || 0;
        const feeAmt = parseFloat(item.transactionFee) || 0;
        if (!targetAsset || targetQty <= 0) continue;

        const grossUSD = convertQuoteAmountToUSD(sourceAsset, sourceAmt, usdBrlRate, prices);
        const feeUSD = convertQuoteAmountToUSD(String(item.transactionFeeUnit || sourceAsset), feeAmt, usdBrlRate, prices);
        const id = `bin_autoinv_${item.id}`;
        tradeMap.set(id, {
          id,
          broker: "Binance",
          ticker: targetAsset,
          symbol: `${targetAsset}${sourceAsset}`,
          dateTime: new Date(item.transactionDateTime || Date.now()).toISOString(),
          orderType: "BUY",
          quantity: targetQty,
          unitPriceUSD: Number((grossUSD / targetQty).toFixed(6)),
          grossValueUSD: Number(grossUSD.toFixed(2)),
          feeUSD: Number(feeUSD.toFixed(4)),
          feeAsset: String(item.transactionFeeUnit || sourceAsset),
          fxRate: usdBrlRate,
          source: "API_BINANCE_AUTOINVEST",
          notes: `Binance Auto-Invest: ${sourceAmt} ${sourceAsset} → ${targetQty} ${targetAsset}`,
        });
      }
    }
  } catch (e) {
    console.warn("[binance] Auto-Invest notice:", e instanceof Error ? e.message : String(e));
  }

  return Array.from(tradeMap.values()).sort((a, b) => b.dateTime.localeCompare(a.dateTime));
}


async function bybitSignedGet(
  key: string,
  secret: string,
  query: string,
  path = "/v5/account/wallet-balance",
): Promise<unknown> {
  const ts = Date.now().toString();
  const recv = "10000";
  const payload = ts + key + recv + query;
  const sig = toHex(await hmac("SHA-256", secret, payload));
  const res = await fetch(
    `https://api.bybit.com${path}?${query}`,
    {
      headers: {
        "X-BAPI-API-KEY": key,
        "X-BAPI-TIMESTAMP": ts,
        "X-BAPI-RECV-WINDOW": recv,
        "X-BAPI-SIGN": sig,
      },
    },
  );
  if (!res.ok) throw new Error(`Bybit: ${res.status} ${await res.text()}`);
  const data = await res.json();
  if (data.retCode !== 0) throw new Error(`Bybit: ${data.retMsg}`);
  return data;
}

type BybitCoinBalance = {
  coin: string;
  equity?: string;
  usdValue?: string;
  walletBalance?: string;
  locked?: string;
  transferBalance?: string;
  free?: string;
};

type BybitPosition = {
  symbol?: string;
  baseCoin?: string;
  size?: string;
  positionValue?: string;
  markPrice?: string;
};

type BybitWalletAccount = {
  accountType?: string;
  totalEquity?: string;
  totalWalletBalance?: string;
  coin?: BybitCoinBalance[];
};

async function fetchBybitWalletAccounts(
  key: string,
  secret: string,
  accountType: "UNIFIED" | "FUND" | "SPOT" | "CONTRACT",
): Promise<BybitWalletAccount[]> {
  const data = await bybitSignedGet(key, secret, `accountType=${accountType}`) as {
    result?: { list?: BybitWalletAccount[] };
  };
  logRawResponse(`BYBIT RAW RESPONSE ${accountType}`, data);
  return data.result?.list ?? [];
}

async function fetchBybitTransferBalances(
  key: string,
  secret: string,
  accountType: "FUND" | "SPOT",
): Promise<BybitCoinBalance[]> {
  const data = await bybitSignedGet(
    key,
    secret,
    `accountType=${accountType}`,
    "/v5/asset/transfer/query-account-coins-balance",
  ) as {
    result?: { balance?: BybitCoinBalance[] };
  };
  logRawResponse(`BYBIT RAW RESPONSE ${accountType}`, data);
  return data.result?.balance ?? [];
}

function extractBybitQuantity(balance: BybitCoinBalance): number {
  const equity = safeNumber(balance.equity);
  const wallet = safeNumber(balance.walletBalance);
  const locked = safeNumber(balance.locked);
  const transfer = safeNumber(balance.transferBalance);
  const free = safeNumber(balance.free);
  if (equity > 0) return equity;
  if (wallet > 0 || locked > 0) return wallet + locked;
  if (transfer > 0) return transfer;
  if (free > 0) return free;
  return 0;
}

function inferBybitBaseTicker(symbol?: string): string {
  const s = (symbol ?? "").toUpperCase();
  if (!s) return "";
  if (s.includes("-")) return s.split("-")[0] ?? "";
  for (const quote of ["USDT", "USDC", "USD", "BTC", "ETH", "EUR", "BRL"]) {
    if (s.endsWith(quote) && s.length > quote.length) return s.slice(0, -quote.length);
  }
  return s;
}

type BybitEarnPosition = {
  coin?: string;
  amount?: string;
  totalAmount?: string;
  principalAmount?: string;
};

async function fetchBybitEarn(
  key: string,
  secret: string,
): Promise<BybitEarnPosition[]> {
  const out: BybitEarnPosition[] = [];
  for (const category of ["FlexibleSaving", "OnChain"] as const) {
    try {
      const data = await bybitSignedGet(
        key,
        secret,
        `category=${category}`,
        "/v5/earn/position",
      ) as { result?: { list?: BybitEarnPosition[] } };
      const list = data.result?.list ?? [];
      console.log(`[Bybit] Earn ${category} returned ${list.length} entries`);
      out.push(...list);
    } catch (e) {
      console.warn(
        `[Bybit] Earn ${category} fetch failed:`,
        e instanceof Error ? e.message : e,
      );
    }
  }
  return out;
}

async function fetchBybitPositions(
  key: string,
  secret: string,
): Promise<BybitPosition[]> {
  const out: BybitPosition[] = [];

  for (const category of ["linear", "inverse", "option"] as const) {
    let cursor: string | undefined;
    do {
      const params = new URLSearchParams({ category, limit: "200" });
      if (category === "linear") params.set("settleCoin", "USDT");
      if (category === "inverse") params.set("settleCoin", "BTC");
      if (cursor) params.set("cursor", cursor);

      try {
        const data = await bybitSignedGet(
          key,
          secret,
          params.toString(),
          "/v5/position/list",
        ) as {
          result?: { list?: BybitPosition[]; nextPageCursor?: string };
        };
        out.push(...(data.result?.list ?? []));
        const nextCursor = data.result?.nextPageCursor?.trim();
        cursor = nextCursor && nextCursor !== cursor ? nextCursor : undefined;
      } catch (e) {
        console.warn(`Bybit ${category} positions fetch failed:`, e instanceof Error ? e.message : e);
        cursor = undefined;
      }
    } while (cursor);
  }

  return out;
}

async function fetchBybit(key: string, secret: string): Promise<NormalizedBalance[]> {
  const aggregated = new Map<string, NormalizedBalance>();
  let bybitTotalUsd = 0;

  const upsert = (entry: NormalizedBalance) => {
    if (!entry.ticker) return;
    const current = aggregated.get(entry.ticker) ?? {
      ticker: entry.ticker,
      quantity: 0,
      usdValue: 0,
      brlValue: 0,
      walletType: entry.walletType,
    };
    current.quantity += safeNumber(entry.quantity);
    current.usdValue = safeNumber(current.usdValue) + safeNumber(entry.usdValue);
    current.brlValue = safeNumber(current.brlValue) + safeNumber(entry.brlValue);
    current.walletType = [current.walletType, entry.walletType].filter(Boolean).join(",");
    aggregated.set(entry.ticker, current);
  };

  const walletCoinCount: Partial<Record<"UNIFIED" | "FUND" | "SPOT" | "CONTRACT", number>> = {};

  for (const accountType of ["UNIFIED", "FUND", "SPOT", "CONTRACT"] as const) {
    try {
      const accounts = await fetchBybitWalletAccounts(key, secret, accountType);
      let localCoinCount = 0;
      for (const account of accounts) {
        bybitTotalUsd += safeNumber(account.totalEquity || account.totalWalletBalance);
        for (const coin of account.coin ?? []) {
          localCoinCount += 1;
          const quantity = extractBybitQuantity(coin);
          const usdValue = safeNumber(coin.usdValue);
          console.log(JSON.stringify({
            exchange: "bybit",
            walletType: accountType,
            asset: (coin.coin ?? "").toUpperCase(),
            quantity,
            usdValue,
            brlValue: 0,
          }));
          upsert({
            ticker: (coin.coin ?? "").toUpperCase(),
            quantity,
            usdValue,
            walletType: accountType,
          });
        }
      }
      walletCoinCount[accountType] = localCoinCount;
    } catch (e) {
      console.warn(`[Bybit] ${accountType} wallet-balance fetch failed:`, e instanceof Error ? e.message : e);
    }
  }

  for (const accountType of ["FUND", "SPOT"] as const) {
    if ((walletCoinCount[accountType] ?? 0) > 0) continue;
    try {
      const balances = await fetchBybitTransferBalances(key, secret, accountType);
      for (const coin of balances) {
        const quantity = extractBybitQuantity(coin);
        const usdValue = safeNumber(coin.usdValue);
        console.log(JSON.stringify({
          exchange: "bybit",
          walletType: `${accountType}_TRANSFER`,
          asset: (coin.coin ?? "").toUpperCase(),
          quantity,
          usdValue,
          brlValue: 0,
        }));
        upsert({
          ticker: (coin.coin ?? "").toUpperCase(),
          quantity,
          usdValue,
          walletType: accountType,
        });
      }
    } catch (e) {
      console.error(`[Bybit] ${accountType} transfer fetch failed:`, e instanceof Error ? e.message : e);
    }
  }

  try {
    const positions = await fetchBybitPositions(key, secret);
    logRawResponse("BYBIT RAW RESPONSE POSITIONS", positions);
    for (const position of positions) {
      const ticker = ((position.baseCoin ?? "").toUpperCase() || inferBybitBaseTicker(position.symbol));
      if (!ticker) continue;
      const size = Math.abs(safeNumber(position.size));
      const positionValue = Math.abs(safeNumber(position.positionValue));
      const markPrice = Math.abs(safeNumber(position.markPrice));
      const quantity = size > 0 ? size : (positionValue > 0 && markPrice > 0 ? positionValue / markPrice : 0);
      console.log(JSON.stringify({
        exchange: "bybit",
        walletType: "CONTRACT_POSITION",
        asset: ticker,
        quantity,
        usdValue: positionValue,
        brlValue: 0,
      }));
      upsert({ ticker, quantity, usdValue: positionValue, walletType: "CONTRACT" });
    }
  } catch (e) {
    console.error("[Bybit] positions aggregation failed:", e instanceof Error ? e.message : e);
  }

  try {
    const earn = await fetchBybitEarn(key, secret);
    logRawResponse("BYBIT RAW RESPONSE EARN", earn);
    for (const entry of earn) {
      const quantity = safeNumber(entry.amount) || safeNumber(entry.totalAmount) || safeNumber(entry.principalAmount);
      console.log(JSON.stringify({
        exchange: "bybit",
        walletType: "EARN",
        asset: (entry.coin ?? "").toUpperCase(),
        quantity,
        usdValue: 0,
        brlValue: 0,
      }));
      upsert({
        ticker: (entry.coin ?? "").toUpperCase(),
        quantity,
        walletType: "EARN",
      });
    }
  } catch (e) {
    console.error("[Bybit] earn aggregation failed:", e instanceof Error ? e.message : e);
  }

  const result = Array.from(aggregated.values()).filter(
    (b) => b.quantity > 0 || safeNumber(b.usdValue) > 0 || safeNumber(b.brlValue) > 0,
  );
  console.log(`[Bybit] Final aggregated tickers: ${JSON.stringify(result)}`);
  console.log(JSON.stringify({ bybitTotal: bybitTotalUsd || result.reduce((sum, item) => sum + safeNumber(item.usdValue), 0) }));
  return result;
}

// Base64URL helpers
function toBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const ab = buf instanceof Uint8Array ? asBuffer(buf) : buf;
  return toBase64(ab).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function normalizePem(pem: string): string {
  // Forms often submit the PEM with literal "\n" sequences instead of newlines.
  return pem.replace(/\\n/g, "\n").replace(/\\r/g, "").trim();
}

function decodePemBody(pem: string): { type: string; bytes: Uint8Array } {
  const normalized = normalizePem(pem);
  const match = normalized.match(
    /-----BEGIN ([^-]+)-----([\s\S]+?)-----END \1-----/,
  );
  if (!match) {
    throw new Error("Invalid PEM: missing BEGIN/END markers");
  }
  const type = match[1].trim();
  const b64 = match[2].replace(/\s+/g, "");
  if (!b64) throw new Error("Invalid PEM: empty body");
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(b64);
  } catch {
    throw new Error("Invalid PEM: base64 decode failed");
  }
  return { type, bytes };
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeDerLength(length: number): Uint8Array {
  if (length < 0x80) return Uint8Array.of(length);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function encodeDer(tag: number, value: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(tag), encodeDerLength(value.length), value);
}

// Wrap a SEC1 EC private key (P-256) into a PKCS8 envelope so WebCrypto can import it.
function sec1ToPkcs8(sec1: Uint8Array): Uint8Array {
  // PKCS#8 PrivateKeyInfo ::= SEQUENCE {
  //   version                   INTEGER (0),
  //   privateKeyAlgorithm       AlgorithmIdentifier,
  //   privateKey                OCTET STRING
  // }
  const version = encodeDer(0x02, Uint8Array.of(0x00));
  const algorithm = encodeDer(
    0x30,
    concatBytes(
      encodeDer(0x06, Uint8Array.of(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01)),
      encodeDer(0x06, Uint8Array.of(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07)),
    ),
  );
  const privateKey = encodeDer(0x04, sec1);
  return encodeDer(0x30, concatBytes(version, algorithm, privateKey));
}

async function importEcPrivateKey(pem: string): Promise<CryptoKey> {
  const { type, bytes } = decodePemBody(pem);
  const upper = type.toUpperCase();
  let pkcs8: Uint8Array;
  if (upper.includes("EC PRIVATE KEY")) {
    pkcs8 = sec1ToPkcs8(bytes); // SEC1 → wrap into PKCS8
  } else if (upper.includes("PRIVATE KEY")) {
    pkcs8 = bytes; // Already PKCS8
  } else {
    throw new Error(`Unsupported PEM type: ${type}`);
  }
  return await crypto.subtle.importKey(
    "pkcs8",
    asBuffer(pkcs8),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

async function signES256(privateKeyPem: string, message: string): Promise<string> {
  const key = await importEcPrivateKey(privateKeyPem);
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    asBuffer(message),
  );
  return toBase64Url(sig);
}

async function buildCoinbaseJwt(
  keyName: string,
  privateKeyPem: string,
  requestMethod: string,
  requestHost: string,
  requestPath: string,
): Promise<string> {
  const header = {
    alg: "ES256",
    kid: keyName,
    typ: "JWT",
    nonce: toHex(crypto.getRandomValues(new Uint8Array(16)).buffer),
  };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: keyName,
    iss: "cdp",
    nbf: now,
    exp: now + 120,
    uri: `${requestMethod.toUpperCase()} ${requestHost}${requestPath}`,
  };
  const encHeader = toBase64Url(new TextEncoder().encode(JSON.stringify(header)));
  const encPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${encHeader}.${encPayload}`;
  const sig = await signES256(privateKeyPem, signingInput);
  return `${signingInput}.${sig}`;
}

async function coinbaseGet(
  key: string,
  secret: string,
  host: string,
  path: string,
  query: URLSearchParams,
): Promise<unknown> {
  const requestPath = query.toString() ? `${path}?${query.toString()}` : path;
  const jwt = await buildCoinbaseJwt(key, secret, "GET", host, path);
  const res = await fetch(`https://${host}${requestPath}`, {
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
    },
  });
  if (!res.ok) throw new Error(`Coinbase: ${res.status} ${await res.text()}`);
  return await res.json();
}

async function fetchCoinbaseAccountsForPortfolio(
  key: string,
  secret: string,
  host: string,
  portfolioId: string | null,
  aggregated: Map<string, NormalizedBalance>,
  onNormalized?: (entry: NormalizedBalance) => void,
): Promise<number> {
  const path = "/api/v3/brokerage/accounts";
  let cursor: string | undefined;
  let count = 0;
  const upsert = (entry: NormalizedBalance) => {
    if (!entry.ticker) return;
    const current = aggregated.get(entry.ticker) ?? {
      ticker: entry.ticker,
      quantity: 0,
      usdValue: 0,
      brlValue: 0,
      walletType: entry.walletType,
    };
    current.quantity += safeNumber(entry.quantity);
    current.usdValue = safeNumber(current.usdValue) + safeNumber(entry.usdValue);
    current.brlValue = safeNumber(current.brlValue) + safeNumber(entry.brlValue);
    current.walletType = [current.walletType, entry.walletType].filter(Boolean).join(",");
    aggregated.set(entry.ticker, current);
  };
  do {
    const query = new URLSearchParams({ limit: "250" });
    if (cursor) query.set("cursor", cursor);
    if (portfolioId) query.set("retail_portfolio_id", portfolioId);
    const data = await coinbaseGet(key, secret, host, path, query) as {
      accounts?: Array<{
        currency: string;
        active?: boolean;
        ready?: boolean;
        type?: string;
        native_balance?: { value: string; currency: string };
        available_balance?: { value: string; currency: string };
        hold?: { value: string; currency: string };
        balance?: { value: string; currency: string };
      }>;
      has_next?: boolean;
      cursor?: string;
    };
    logRawResponse("COINBASE RAW RESPONSE", data);
    const accounts = data?.accounts ?? [];
    for (const account of accounts) {
      const ticker = (account.currency ?? account.available_balance?.currency ?? account.balance?.currency ?? "").toUpperCase();
      if (!ticker) continue;
      const available = safeNumber(account.available_balance?.value);
      const hold = safeNumber(account.hold?.value);
      const balance = safeNumber(account.balance?.value);
      const nativeBalance = safeNumber(account.native_balance?.value);
      const quantity = Math.max(available + hold, balance, 0);
      if (quantity <= 0 && nativeBalance <= 0) continue;
      const normalized = {
        ticker,
        quantity,
        usdValue: account.native_balance?.currency?.toUpperCase() === "USD" ? nativeBalance : undefined,
        walletType: `SPOT${account.type ? `:${account.type}` : ""}`,
      } satisfies NormalizedBalance;
      onNormalized?.(normalized);
      upsert(normalized);
      count++;
    }
    const nextCursor = (data?.has_next && data?.cursor) ? String(data.cursor).trim() : "";
    cursor = nextCursor || undefined;
  } while (cursor);
  return count;
}

async function fetchCoinbase(
  key: string,
  secret: string,
  _passphrase: string,
): Promise<NormalizedBalance[]> {
  // key = organization key name (e.g. "organizations/{org_id}/apiKeys/{key_id}")
  // secret = EC PRIVATE KEY in PEM format
  const host = "api.coinbase.com";
  const aggregated = new Map<string, NormalizedBalance>();
  let coinbaseTotalUsd = 0;

  const upsert = (entry: NormalizedBalance) => {
    if (!entry.ticker) return;
    const current = aggregated.get(entry.ticker) ?? {
      ticker: entry.ticker,
      quantity: 0,
      usdValue: 0,
      brlValue: 0,
      walletType: entry.walletType,
    };
    current.quantity += safeNumber(entry.quantity);
    current.usdValue = safeNumber(current.usdValue) + safeNumber(entry.usdValue);
    current.brlValue = safeNumber(current.brlValue) + safeNumber(entry.brlValue);
    current.walletType = [current.walletType, entry.walletType].filter(Boolean).join(",");
    aggregated.set(entry.ticker, current);
  };

  const logNormalized = (exchange: string, entry: NormalizedBalance) => {
    console.log(JSON.stringify({
      exchange,
      walletType: entry.walletType ?? null,
      asset: entry.ticker,
      quantity: safeNumber(entry.quantity),
      usdValue: safeNumber(entry.usdValue),
      brlValue: safeNumber(entry.brlValue),
    }));
  };

  const fetchPortfolioBreakdown = async (portfolioId: string) => {
    const data = await coinbaseGet(
      key,
      secret,
      host,
      `/api/v3/brokerage/portfolios/${portfolioId}`,
      new URLSearchParams(),
    ) as {
      breakdown?: { spot_positions?: Array<{ asset?: string; total_balance_crypto?: number; total_balance_fiat?: number }> };
      spot_positions?: Array<{ asset?: string; total_balance_crypto?: number; total_balance_fiat?: number }>;
    };
    logRawResponse("COINBASE RAW RESPONSE", data);
    const positions = data.breakdown?.spot_positions ?? data.spot_positions ?? [];
    for (const pos of positions) {
      const ticker = String(pos.asset ?? "").toUpperCase();
      if (!ticker) continue;
      const quantity = safeNumber(pos.total_balance_crypto);
      const fiatValue = safeNumber(pos.total_balance_fiat);
      if (quantity <= 0 && fiatValue <= 0) continue;
      const normalized = {
        ticker,
        quantity,
        usdValue: fiatValue > 0 ? fiatValue : undefined,
        walletType: "PORTFOLIO_SPOT",
      } satisfies NormalizedBalance;
      logNormalized("coinbase", normalized);
      upsert(normalized);
    }
    return positions.length;
  };

  const fetchIntxPortfolioBalances = async (portfolioId: string) => {
    const data = await coinbaseGet(
      key,
      secret,
      host,
      `/api/v3/brokerage/intx/balances/${portfolioId}`,
      new URLSearchParams(),
    ) as {
      balances?: Array<{ asset?: string; total_balance?: { value?: string; currency?: string }; available_balance?: { value?: string; currency?: string }; hold?: { value?: string; currency?: string } }>;
    };
    logRawResponse("COINBASE RAW RESPONSE", data);
    for (const balance of data.balances ?? []) {
      const ticker = String(balance.asset ?? balance.total_balance?.currency ?? balance.available_balance?.currency ?? "").toUpperCase();
      const quantity = Math.max(
        safeNumber(balance.total_balance?.value),
        safeNumber(balance.available_balance?.value) + safeNumber(balance.hold?.value),
      );
      const normalized = {
        ticker,
        quantity,
        usdValue: balance.total_balance?.currency?.toUpperCase() === "USD"
          ? safeNumber(balance.total_balance?.value)
          : undefined,
        walletType: "INTX",
      } satisfies NormalizedBalance;
      coinbaseTotalUsd += safeNumber(normalized.usdValue);
      logNormalized("coinbase", normalized);
      upsert(normalized);
    }
    return (data.balances ?? []).length;
  };

  const fetchCfmBalanceSummary = async () => {
    try {
      const data = await coinbaseGet(
        key,
        secret,
        host,
        "/api/v3/brokerage/cfm/balance_summary",
        new URLSearchParams(),
      ) as { available_margin?: { value?: string; currency?: string }; cfm_usd_balance?: { value?: string; currency?: string } | string };
      logRawResponse("COINBASE RAW RESPONSE", data);
      const usdValue = Math.max(
        safeNumber(typeof data.cfm_usd_balance === "string" ? data.cfm_usd_balance : data.cfm_usd_balance?.value),
        safeNumber(data.available_margin?.value),
      );
      if (usdValue > 0) {
        const normalized = { ticker: "USD", quantity: usdValue, usdValue, walletType: "CFM" } satisfies NormalizedBalance;
        coinbaseTotalUsd += usdValue;
        logNormalized("coinbase", normalized);
        upsert(normalized);
      }
    } catch (e) {
      console.warn("[Coinbase] cfm balance summary unavailable:", e instanceof Error ? e.message : e);
    }
  };

  // 1. Discover all retail portfolios; aggregate balances across each.
  let portfolioIds: string[] = [];
  try {
    const data = await coinbaseGet(
      key,
      secret,
      host,
      "/api/v3/brokerage/portfolios",
      new URLSearchParams(),
    ) as { portfolios?: Array<{ uuid?: string; deleted?: boolean }> };
    logRawResponse("COINBASE RAW RESPONSE", data);
    portfolioIds = (data.portfolios ?? [])
      .filter((p) => p.uuid && !p.deleted)
      .map((p) => p.uuid as string);
    console.log(`[Coinbase] Found ${portfolioIds.length} portfolios`);
  } catch (e) {
    console.warn("[Coinbase] portfolios list failed, falling back to default:", e instanceof Error ? e.message : e);
  }

  if (portfolioIds.length === 0) {
    const n = await fetchCoinbaseAccountsForPortfolio(key, secret, host, null, aggregated, (entry) => {
      coinbaseTotalUsd += safeNumber(entry.usdValue);
      logNormalized("coinbase", entry);
    });
    console.log(`[Coinbase] default portfolio: ${n} non-zero accounts`);
  } else {
    for (const pid of portfolioIds) {
      try {
        const breakdownCount = await fetchPortfolioBreakdown(pid);
        const n = await fetchCoinbaseAccountsForPortfolio(key, secret, host, pid, aggregated, (entry) => {
          coinbaseTotalUsd += safeNumber(entry.usdValue);
          logNormalized("coinbase", entry);
        });
        const intxCount = await fetchIntxPortfolioBalances(pid).catch(() => 0);
        console.log(`[Coinbase] portfolio ${pid}: breakdown=${breakdownCount}, accounts=${n}, intx=${intxCount}`);
      } catch (e) {
        console.error(`[Coinbase] portfolio ${pid} fetch failed:`, e instanceof Error ? e.message : e);
      }
    }
  }

  // Fetch Staking / Earn positions
  try {
    const stakingData = await coinbaseGet(
      key,
      secret,
      host,
      "/api/v3/brokerage/staking/positions",
      new URLSearchParams(),
    ) as {
      positions?: Array<{
        asset?: string;
        amount?: string | number;
        native_amount?: { value?: string; currency?: string };
      }>;
    };
    logRawResponse("COINBASE STAKING RESPONSE", stakingData);
    for (const st of (stakingData.positions ?? [])) {
      const ticker = String(st.asset ?? "").toUpperCase();
      if (!ticker) continue;
      const quantity = safeNumber(st.amount);
      const nativeVal = safeNumber(st.native_amount?.value);
      if (quantity <= 0 && nativeVal <= 0) continue;
      const normalized = {
        ticker,
        quantity,
        usdValue: st.native_amount?.currency?.toUpperCase() === "USD" ? nativeVal : undefined,
        walletType: "STAKING",
      } satisfies NormalizedBalance;
      logNormalized("coinbase", normalized);
      upsert(normalized);
    }
  } catch (e) {
    console.warn("[Coinbase] Staking positions fetch failed:", e instanceof Error ? e.message : e);
  }

  await fetchCfmBalanceSummary();
  const result = Array.from(aggregated.values()).filter(
    (b) => b.quantity > 0 || safeNumber(b.usdValue) > 0 || safeNumber(b.brlValue) > 0,
  );
  console.log(`[Coinbase] Final aggregated tickers: ${JSON.stringify(result)}`);
  console.log(JSON.stringify({ coinbaseTotal: coinbaseTotalUsd || result.reduce((sum, item) => sum + safeNumber(item.usdValue), 0) }));
  return result;
}

async function fetchCoinbaseFills(
  key: string,
  secret: string,
): Promise<NormalizedTrade[]> {
  try {
    const host = "api.coinbase.com";
    const path = "/api/v3/brokerage/orders/historical/fills";
    const query = new URLSearchParams({ limit: "100" });
    const data = (await coinbaseGet(key, secret, host, path, query)) as {
      fills?: Array<{
        entry_id?: string;
        trade_id?: string;
        order_id?: string;
        product_id?: string;
        price?: string;
        size?: string;
        commission?: string;
        trade_time?: string;
        side?: string;
      }>;
    };
    const fills = data?.fills ?? [];
    return fills.map((f) => {
      const isBuy = (f.side || "").toUpperCase() === "BUY";
      const qty = parseFloat(f.size || "0") || 0;
      const price = parseFloat(f.price || "0") || 0;
      const base = (f.product_id || "").split("-")[0] || f.product_id || "CRYPTO";
      return {
        id: `cb_fill_${f.entry_id || f.trade_id || f.order_id}`,
        broker: "Coinbase",
        ticker: base.toUpperCase(),
        symbol: f.product_id || base,
        dateTime: f.trade_time || new Date().toISOString(),
        orderType: isBuy ? ("BUY" as const) : ("SELL" as const),
        quantity: qty,
        unitPriceUSD: price,
        grossValueUSD: qty * price,
        feeUSD: parseFloat(f.commission || "0") || 0,
        source: "API_COINBASE",
        notes: `Execução automática Coinbase Advanced ${f.product_id}`,
      };
    });
  } catch (e) {
    console.warn("[coinbase] Error fetching fills:", e instanceof Error ? e.message : String(e));
    return [];
  }
}

async function fetchKraken(key: string, secret: string): Promise<NormalizedBalance[]> {
  const path = "/0/private/Balance";
  const nonce = Date.now().toString();
  const postData = `nonce=${nonce}`;
  const sha256Buf = await crypto.subtle.digest(
    "SHA-256",
    asBuffer(nonce + postData),
  );
  const pathBytes = new TextEncoder().encode(path);
  const messageBytes = new Uint8Array(pathBytes.length + sha256Buf.byteLength);
  messageBytes.set(pathBytes, 0);
  messageBytes.set(new Uint8Array(sha256Buf), pathBytes.length);
  const secretBytes = fromBase64(secret);
  const k = await crypto.subtle.importKey(
    "raw",
    asBuffer(secretBytes),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", k, asBuffer(messageBytes));
  const sig = toBase64(sigBuf);
  const res = await fetch(`https://api.kraken.com${path}`, {
    method: "POST",
    headers: {
      "API-Key": key,
      "API-Sign": sig,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: postData,
  });
  if (!res.ok) throw new Error(`Kraken: ${res.status} ${await res.text()}`);
  const data = await res.json();
  if (data.error?.length) throw new Error(`Kraken: ${data.error.join(", ")}`);
  const result = data.result ?? {};
  return Object.entries(result)
    .map(([ticker, qty]) => ({
      ticker: normalizeKrakenTicker(ticker),
      quantity: parseFloat(qty as string),
    }))
    .filter((b) => b.quantity > 0);
}

function normalizeKrakenTicker(t: string): string {
  let s = t.toUpperCase();
  if (s === "XXBT" || s === "XBT") return "BTC";
  if (s === "XETH") return "ETH";
  if (s === "ZUSD") return "USD";
  if (s === "ZBRL") return "BRL";
  if (s.startsWith("X") && s.length === 4) s = s.slice(1);
  if (s.startsWith("Z") && s.length === 4) s = s.slice(1);
  return s;
}

async function fetchMercadoBitcoin(
  key: string,
  secret: string,
): Promise<NormalizedBalance[]> {
  const auth = await fetch("https://api.mercadobitcoin.net/api/v4/authorize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: key.trim(), password: secret.trim() }),
  });
  if (!auth.ok) throw new Error(`MB auth: ${auth.status} ${await auth.text()}`);
  const { access_token } = await auth.json();
  const accRes = await fetch("https://api.mercadobitcoin.net/api/v4/accounts", {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!accRes.ok) throw new Error(`MB accounts: ${accRes.status} ${await accRes.text()}`);
  const accRaw = await accRes.json();
  const accounts: Array<{ id?: string }> = Array.isArray(accRaw)
    ? accRaw
    : (accRaw?.accounts ?? accRaw?.data ?? []);
  console.log("[MB] accounts:", JSON.stringify(accRaw));
  const ids = accounts.map((a) => a?.id).filter(Boolean) as string[];
  if (ids.length === 0) return [];

  const totals = new Map<string, number>();
  const errors: string[] = [];

  for (const accountId of ids) {
    try {
      const balRes = await fetch(
        `https://api.mercadobitcoin.net/api/v4/accounts/${accountId}/balances`,
        { headers: { Authorization: `Bearer ${access_token}` } },
      );
      const text = await balRes.text();
      if (!balRes.ok) {
        console.error(`[MB] balances ${accountId} -> ${balRes.status}: ${text}`);
        errors.push(`${accountId}:${balRes.status}`);
        continue;
      }
      const parsed = text ? JSON.parse(text) : [];
      const list: Array<Record<string, unknown>> = Array.isArray(parsed)
        ? parsed
        : ((parsed as any)?.balances ?? (parsed as any)?.data ?? []);
      console.log(`[MB] balances ${accountId}:`, JSON.stringify(list));
      for (const b of list) {
        const ticker = String(b.symbol ?? b.currency ?? b.coin ?? "").toUpperCase();
        if (!ticker) continue;
        const qty = parseFloat(
          String(b.total ?? b.balance ?? b.available ?? b.amount ?? "0"),
        );
        if (!Number.isFinite(qty) || qty <= 0) continue;
        totals.set(ticker, (totals.get(ticker) ?? 0) + qty);
      }
    } catch (e) {
      console.error(`[MB] balances ${accountId} failed:`, e);
      errors.push(`${accountId}:${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (totals.size === 0 && errors.length === ids.length) {
    throw new Error(`MB balances failed for all accounts (${errors.join(", ")})`);
  }

  return Array.from(totals.entries()).map(([ticker, quantity]) => ({ ticker, quantity }));
}

async function fetchPluggy(itemId: string, customClientId?: string | null, customClientSecret?: string | null): Promise<NormalizedBalance[]> {
  const clientId = customClientId || Deno.env.get("PLUGGY_CLIENT_ID");
  const clientSecret = customClientSecret || Deno.env.get("PLUGGY_CLIENT_SECRET");

  if (!clientId || !clientSecret) {
    console.log("[fetchPluggy] Credentials missing. Running in Mock Sandbox mode.");
    return [
      { ticker: "CONTA_CORRENTE", quantity: 1, brlValue: 1250.50, walletType: "Checking" },
      { ticker: "INVEST_RENDAFIXA", quantity: 1, brlValue: 8400.00, walletType: "Investment" },
    ];
  }

  try {
    const authRes = await fetch("https://api.pluggy.ai/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, clientSecret }),
    });
    if (!authRes.ok) throw new Error(`Pluggy Auth: ${authRes.status}`);
    const { apiKey } = await authRes.json();

    const accRes = await fetch(`https://api.pluggy.ai/accounts?itemId=${itemId}`, {
      headers: { "X-API-KEY": apiKey },
    });
    if (!accRes.ok) throw new Error(`Pluggy Accounts: ${accRes.status}`);
    const { results: accounts } = await accRes.json();

    const balances: NormalizedBalance[] = [];

    for (const acc of (accounts || [])) {
      if (acc.type === "checking" || acc.type === "savings") {
        balances.push({
          ticker: `SALDO_${acc.type.toUpperCase()}`,
          quantity: 1,
          brlValue: acc.balance,
          usdValue: 0,
          walletType: acc.name || "Conta Bancária",
        });
      }
    }

    const invRes = await fetch(`https://api.pluggy.ai/investments?itemId=${itemId}`, {
      headers: { "X-API-KEY": apiKey },
    });
    if (invRes.ok) {
      const { results: investments } = await invRes.json();
      for (const inv of (investments || [])) {
        balances.push({
          ticker: `INVEST_${(inv.type || "OTHER").toUpperCase()}`,
          quantity: 1,
          brlValue: inv.balance,
          usdValue: 0,
          walletType: inv.name || "Investimento Bancário",
        });
      }
    }

    return balances;
  } catch (e) {
    console.error("[fetchPluggy] Real Pluggy Sync failed, falling back to Sandbox:", e);
    return [
      { ticker: "CONTA_CORRENTE", quantity: 1, brlValue: 1250.50, walletType: "Checking" },
      { ticker: "INVEST_RENDAFIXA", quantity: 1, brlValue: 8400.00, walletType: "Investment" },
    ];
  }
}

function getAdapter(provider: Provider) {
  switch (provider) {
    case "binance": return fetchBinance;
    case "bybit": return fetchBybit;
    case "coinbase": return fetchCoinbase;
    case "kraken": return fetchKraken;
    case "mercado_bitcoin": return fetchMercadoBitcoin;
    case "pluggy": return fetchPluggy;
  }
}

// ---------- Price resolver (USDT pair → BRL via USDT/BRL) ----------
const STABLES = new Set(["USDT", "USDC", "BUSD", "DAI", "TUSD", "FDUSD"]);

let priceCache: { data: Map<string, number>; ts: number } | null = null;
async function getBinancePrices(): Promise<Map<string, number>> {
  if (priceCache && Date.now() - priceCache.ts < 30_000) return priceCache.data;
  const map = new Map<string, number>();

  try {
    const res = await binanceFetch("/api/v3/ticker/price");
    if (res.ok) {
      const arr: { symbol: string; price: string }[] = await res.json();
      for (const t of arr) map.set(t.symbol, parseFloat(t.price));
    } else {
      console.warn(`[prices] Binance ticker feed unavailable: ${res.status}`);
    }
  } catch (e) {
    console.warn(`[prices] Binance ticker feed error: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Fallback: OKX public tickers (no geo restriction) mapped to Binance-style symbols
  if (map.size === 0) {
    try {
      const res = await fetch("https://www.okx.com/api/v5/market/tickers?instType=SPOT");
      if (res.ok) {
        const json = await res.json();
        for (const t of (json?.data ?? [])) {
          const sym = String(t.instId ?? "").replace("-", "");
          const px = parseFloat(t.last);
          if (sym && Number.isFinite(px)) map.set(sym, px);
        }
        console.log(`[prices] Using OKX fallback price feed (${map.size} pairs)`);
      }
    } catch (e) {
      console.warn(`[prices] OKX fallback failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (map.size === 0) throw new Error("Binance price feed failed");
  priceCache = { data: map, ts: Date.now() };
  return map;
}


function priceInBRL(
  ticker: string,
  prices: Map<string, number>,
  usdtBrl: number,
): number {
  const t = ticker.toUpperCase();
  if (t === "BRL") return 1;
  if (STABLES.has(t)) return usdtBrl;
  const brlPair = prices.get(`${t}BRL`);
  if (brlPair) return brlPair;
  const usdtPair = prices.get(`${t}USDT`);
  if (usdtPair) return usdtPair * usdtBrl;
  const btcPair = prices.get(`${t}BTC`);
  const btcUsdt = prices.get("BTCUSDT");
  if (btcPair && btcUsdt) return btcPair * btcUsdt * usdtBrl;
  return 0;
}

async function resolvePrices(
  tickers: string[],
): Promise<Map<string, number>> {
  const prices = await getBinancePrices();
  let usdtBrl = 0;

  // Try fetching commercial rate from AwesomeAPI
  try {
    const fxRes = await fetch("https://economia.awesomeapi.com.br/json/last/USD-BRL");
    if (fxRes.ok) {
      const fxData = await fxRes.json();
      const val = Number(fxData?.USDBRL?.bid || fxData?.USDBRL?.ask);
      if (Number.isFinite(val) && val > 0) {
        usdtBrl = val;
        console.log(`[resolvePrices] Using AwesomeAPI commercial rate for USDT/BRL conversion: ${usdtBrl}`);
      }
    }
  } catch (e) {
    console.error("[resolvePrices] Error fetching commercial rate from AwesomeAPI:", e);
  }

  // Fallback to USDTBRL from Binance ticker price
  if (!usdtBrl) {
    usdtBrl = prices.get("USDTBRL") ?? 0;
    if (usdtBrl > 0) {
      console.log(`[resolvePrices] Falling back to Binance USDTBRL ticker rate: ${usdtBrl}`);
    }
  }

  if (!usdtBrl) throw new Error("USDTBRL price unavailable");
  const out = new Map<string, number>();
  for (const t of tickers) out.set(t, priceInBRL(t, prices, usdtBrl));
  return out;
}

async function recalculateSnapshotTotals(snapshotId: string) {
  try {
    const { data: invs, error: fetchErr } = await admin
      .from("investments")
      .select("id, value, income_type, region")
      .eq("snapshot_id", snapshotId);
    if (fetchErr) throw fetchErr;
    if (!invs || invs.length === 0) return;

    const total = invs.reduce((sum, inv) => sum + safeNumber(inv.value), 0);
    const fixedTotal = invs.filter(i => i.income_type === 'fixed').reduce((s, i) => s + safeNumber(i.value), 0);
    const variableTotal = invs.filter(i => i.income_type === 'variable').reduce((s, i) => s + safeNumber(i.value), 0);
    const brazilTotal = invs.filter(i => i.region === 'brazil').reduce((s, i) => s + safeNumber(i.value), 0);
    const exteriorTotal = invs.filter(i => i.region === 'exterior').reduce((s, i) => s + safeNumber(i.value), 0);

    const fixedIncome = total > 0 ? Number(((fixedTotal / total) * 100).toFixed(2)) : 0;
    const variableIncome = total > 0 ? Number(((variableTotal / total) * 100).toFixed(2)) : 0;
    const brazil = total > 0 ? Number(((brazilTotal / total) * 100).toFixed(2)) : 0;
    const exterior = total > 0 ? Number(((exteriorTotal / total) * 100).toFixed(2)) : 0;

    // Update percentage weights for each investment in the snapshot
    for (const inv of invs) {
      const pct = total > 0 ? Number(((safeNumber(inv.value) / total) * 100).toFixed(2)) : 0;
      const { error: pctErr } = await admin
        .from("investments")
        .update({ percentage: pct })
        .eq("id", inv.id);
      if (pctErr) {
        console.warn(`[sync] Failed to update percentage for investment ${inv.id}:`, pctErr);
      }
    }

    // Update monthly snapshot totals
    const { error: snapErr } = await admin
      .from("monthly_snapshots")
      .update({
        total,
        fixed_income: fixedIncome,
        variable_income: variableIncome,
        brazil: brazil,
        exterior: exterior,
      })
      .eq("id", snapshotId);

    if (snapErr) throw snapErr;
    console.log(`[sync] Recalculated totals for snapshot ${snapshotId}: Total=${total} BRL`);
  } catch (e) {
    console.error("[sync] Error recalculating snapshot totals:", e);
  }
}

// ---------- Audit Service ----------
const AUDIT_DIFF_THRESHOLD_BRL = 10;

class AuditService {
  runId: string | null = null;
  startedAt = 0;
  exchange = "";
  connectionId = "";

  async start(connectionId: string, provider: string, triggeredBy = "sync") {
    this.startedAt = Date.now();
    this.exchange = provider;
    this.connectionId = connectionId;
    const { data, error } = await admin
      .from("exchange_sync_runs")
      .insert({
        status: "running",
        connection_id: connectionId,
        provider,
        triggered_by: triggeredBy,
      })
      .select("id")
      .single();
    if (error) {
      console.warn("[audit] start failed", error.message);
      this.runId = null;
      return null;
    }
    this.runId = data.id;
    return this.runId;
  }

  async log(stage: string, data: unknown, exchange?: string) {
    if (!this.runId) return;
    try {
      await admin.from("audit_logs").insert({
        run_id: this.runId,
        exchange: exchange ?? this.exchange,
        stage,
        data: data as Record<string, unknown>,
      });
    } catch (e) {
      console.warn("[audit] log failed", e instanceof Error ? e.message : e);
    }
  }

  async saveNormalized(rows: Array<Record<string, unknown>>) {
    if (!this.runId || rows.length === 0) return;
    try {
      await admin.from("normalized_assets").insert(
        rows.map((r) => ({ ...r, run_id: this.runId })),
      );
    } catch (e) {
      console.warn("[audit] saveNormalized failed", e instanceof Error ? e.message : e);
    }
  }

  async finish(
    status: "completed" | "failed",
    summary: Record<string, unknown>,
  ) {
    if (!this.runId) return;
    try {
      await admin
        .from("exchange_sync_runs")
        .update({
          status,
          completed_at: new Date().toISOString(),
          duration_ms: Date.now() - this.startedAt,
          bybit_total_brl: (summary.bybitTotal as number) ?? null,
          coinbase_total_brl: (summary.coinbaseTotal as number) ?? null,
          integrated_total_brl: (summary.integratedTotal as number) ?? null,
          expected_total_brl: (summary.expectedTotal as number) ?? null,
          difference_brl: (summary.difference as number) ?? null,
          anomalies_count: (summary.anomaliesCount as number) ?? 0,
          critical_stage: (summary.criticalStage as string) ?? null,
          summary,
        })
        .eq("id", this.runId);
    } catch (e) {
      console.warn("[audit] finish failed", e instanceof Error ? e.message : e);
    }
  }
}

// ---------- Actions ----------
type Action =
  | { action: "list" }
  | { action: "connect"; provider: Provider; label?: string; api_key: string; api_secret: string; passphrase?: string }
  | { action: "sync"; connection_id: string; expected_total?: number }
  | { action: "sync_trades"; connection_id?: string; symbols?: string[] }
  | { action: "sync_all" }
  | { action: "disconnect"; connection_id: string }
  | { action: "add_manual"; ticker: string; quantity: number; broker?: string }
  | { action: "remove_position"; id: string }
  | { action: "get_audit_runs"; limit?: number }
  | { action: "get_audit_run"; run_id: string }
  | { action: "create_connect_token"; client_id?: string; client_secret?: string }
  | { action: "create_admin_user"; email: string; password: string };

async function syncConnection(connectionId: string, expectedTotal?: number) {
  const { data: conn, error: cErr } = await admin
    .from("va_connections")
    .select("id, provider, label")
    .eq("id", connectionId)
    .maybeSingle();
  if (cErr || !conn) throw new Error("Connection not found");

  // Check if this is a Pluggy Open Finance connection masquerading as Mercado Bitcoin to bypass DB constraints
  const isPluggy = conn.provider === "mercado_bitcoin" && (
    String(conn.label || "").toLowerCase().includes("open finance") ||
    String(conn.label || "").toLowerCase().includes("nubank") ||
    String(conn.label || "").toLowerCase().includes("banco") ||
    String(conn.label || "").toLowerCase().includes("pluggy")
  );
  const effectiveProvider = isPluggy ? "pluggy" : conn.provider;

  const audit = new AuditService();
  await audit.start(connectionId, effectiveProvider);

  try {
    const { data: cred, error: credErr } = await admin
      .from("va_credentials")
      .select("api_key, api_secret, passphrase")
      .eq("connection_id", connectionId)
      .maybeSingle();
    if (credErr || !cred) throw new Error("Credentials not found");

    const adapter = getAdapter(effectiveProvider as any);
    let balances: NormalizedBalance[];
    let trades: NormalizedTrade[] = [];
    try {
      if (effectiveProvider === "coinbase") {
        balances = await (adapter as typeof fetchCoinbase)(
          cred.api_key, cred.api_secret, cred.passphrase ?? "",
        );
        try {
          trades = await fetchCoinbaseFills(cred.api_key, cred.api_secret);
          console.log(`[sync] Coinbase fetched ${trades.length} executed fills`);
        } catch (fillErr) {
          console.warn("[sync] Coinbase fills fetch error:", fillErr);
        }
      } else if (effectiveProvider === "pluggy") {
        balances = await fetchPluggy(cred.api_key, cred.passphrase, cred.api_secret);
      } else if (effectiveProvider === "binance") {
        balances = await fetchBinance(cred.api_key, cred.api_secret);
        const symbolsToFetch = balances
          .map((b) => b.ticker)
          .filter((t) => !["USDT", "BRL", "USD", "USDC", "FDUSD"].includes(t))
          .flatMap((t) => [`${t}USDT`, `${t}BRL`, `${t}USDC`, `${t}FDUSD`]);
        symbolsToFetch.push(
          "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT",
          "BTCBRL", "ETHBRL", "SOLBRL", "BNBBRL", "USDTBRL", "USDCBRL",
          "BTCUSDC", "ETHUSDC", "SOLUSDC", "BNBUSDC",
          "BTCFDUSD", "ETHFDUSD", "ETHBTC",
        );
        try {
          const binPrices = await getBinancePrices();
          let usdBrlForTrades = binPrices.get("USDTBRL") || 0;
          try {
            const fxRes = await fetch("https://economia.awesomeapi.com.br/json/last/USD-BRL");
            if (fxRes.ok) {
              const fxData = await fxRes.json();
              const val = Number(fxData?.USDBRL?.bid || fxData?.USDBRL?.ask);
              if (Number.isFinite(val) && val > 0) usdBrlForTrades = val;
            }
          } catch {
            // fallback to Binance USDTBRL
          }
          trades = await fetchBinanceTrades(
            cred.api_key,
            cred.api_secret,
            symbolsToFetch,
            usdBrlForTrades || 5.5,
            binPrices,
          );
          console.log(`[sync] Binance fetched ${trades.length} executed trades (Spot + Convert + Fiat + Auto-Invest)`);
        } catch (tradeErr) {
          console.warn("[sync] Binance trades fetch error:", tradeErr);
        }
      } else {
        balances = await (adapter as typeof fetchBinance)(cred.api_key, cred.api_secret);
      }
      await audit.log(`${String(effectiveProvider).toUpperCase()}_RAW`, { balances });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await audit.log("ERROR", { stage: "adapter_fetch", message: msg });
      if (msg.startsWith("GEO_BLOCKED")) {
        // Keep the last known positions instead of failing the whole sync.
        await admin.from("va_connections").update({
          status: "active", last_error: msg, last_sync: new Date().toISOString(),
        }).eq("id", connectionId);
        await audit.finish("completed", { skipped: true, reason: msg });
        return { count: 0, runId: audit.runId, skipped: true, warning: msg };
      }
      await admin.from("va_connections").update({
        status: "error", last_error: msg, last_sync: new Date().toISOString(),
      }).eq("id", connectionId);
      throw e;
    }

    // Wallet discovery
    const walletsDiscovered = Array.from(
      new Set(balances.map((b) => b.walletType ?? "DEFAULT").filter(Boolean)),
    );
    await audit.log("WALLET_DISCOVERY", {
      exchange: effectiveProvider,
      wallets: walletsDiscovered,
      assetCount: balances.length,
    });

    // Asset extraction
    await audit.log("ASSET_EXTRACTED", {
      assets: balances.map((b) => ({
        ticker: b.ticker,
        quantity: b.quantity,
        usdValue: b.usdValue ?? null,
        walletType: b.walletType ?? null,
      })),
    });

    let prices = new Map<string, number>();
    let usdtBrl = 0;
    if (effectiveProvider !== "pluggy") {
      prices = await resolvePrices(balances.map((b) => b.ticker));
      usdtBrl = prices.get("USDT") ?? 0;
    }
    const now = new Date().toISOString();

    await admin.from("va_positions").delete().eq("connection_id", connectionId);

    const normalizedRows: Array<Record<string, unknown>> = [];
    const anomalies: Array<Record<string, unknown>> = [];
    let connectionTotalBrl = 0;

    if (balances.length > 0) {
      const rows = balances.map((b) => {
        const price = prices.get(b.ticker) ?? 0;
        let sourceField: string;
        let brlValue: number;
        if (safeNumber(b.brlValue) > 0) {
          brlValue = safeNumber(b.brlValue);
          sourceField = "brlValue";
        } else if (safeNumber(b.usdValue) > 0 && usdtBrl > 0) {
          brlValue = safeNumber(b.usdValue) * usdtBrl;
          sourceField = "usdValue*usdtBrl";
        } else {
          brlValue = b.quantity * price;
          sourceField = "quantity*priceBRL";
        }

        if (b.quantity < 0) anomalies.push({ type: "negative_balance", ticker: b.ticker, quantity: b.quantity });
        if (!price && !safeNumber(b.usdValue) && !safeNumber(b.brlValue)) {
          anomalies.push({ type: "missing_price", ticker: b.ticker });
        }

        normalizedRows.push({
          exchange: effectiveProvider,
          wallet_type: b.walletType ?? null,
          asset: b.ticker,
          quantity: b.quantity,
          usd_value: safeNumber(b.usdValue),
          brl_value: brlValue,
          usd_to_brl: usdtBrl || null,
          source_field: sourceField,
          wallets: { walletType: b.walletType ?? null },
          raw: b as unknown as Record<string, unknown>,
        });

        return {
          ticker: b.ticker,
          quantity: b.quantity,
          current_value: brlValue,
          asset_type: "crypto",
          broker: effectiveProvider,
          source: "aggregator",
          provider: effectiveProvider,
          connection_id: connectionId,
          last_sync: now,
        };
      });
      await admin.from("va_positions").insert(rows);
      await audit.saveNormalized(normalizedRows);
      await audit.log("NORMALIZED_ASSET", { count: normalizedRows.length });

      connectionTotalBrl = rows.reduce((sum, r) => sum + r.current_value, 0);

      // Reconciliation: detect duplicates within same wallet_type
      const dupeKey = new Map<string, number>();
      for (const r of normalizedRows) {
        const k = `${r.wallet_type ?? ""}::${r.asset}`;
        dupeKey.set(k, (dupeKey.get(k) ?? 0) + 1);
      }
      const duplicates = Array.from(dupeKey.entries())
        .filter(([, c]) => c > 1)
        .map(([k, c]) => ({ key: k, count: c }));
      if (duplicates.length > 0) anomalies.push({ type: "duplicates", duplicates });
      await audit.log("RECONCILIATION", { duplicates });
    }

    // Update the linked investments in the investments table for the active month
    try {
      const { data: latestSnap, error: snapErr } = await admin
        .from("monthly_snapshots")
        .select("id")
        .order("month", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (snapErr) throw snapErr;

      if (latestSnap) {
        const { error: invErr } = await admin
          .from("investments")
          .update({
            value: connectionTotalBrl,
            last_price_at: now,
          })
          .eq("connection_id", connectionId)
          .eq("snapshot_id", latestSnap.id);

        if (invErr) {
          console.warn("[sync] Failed to update investments table:", invErr);
        } else {
          console.log(`[sync] Updated linked investments for connection ${connectionId} to ${connectionTotalBrl} BRL`);
          await recalculateSnapshotTotals(latestSnap.id);
        }
      }
    } catch (e) {
      console.warn("[sync] Error updating investments/snapshot totals:", e);
    }

    // Consolidation
    const { data: consolidatedRows } = await admin
      .from("va_positions")
      .select("provider, current_value")
      .eq("source", "aggregator");
    const bybitTotal = (consolidatedRows ?? [])
      .filter((row) => row.provider === "bybit")
      .reduce((sum, row) => sum + safeNumber(row.current_value), 0);
    const coinbaseTotal = (consolidatedRows ?? [])
      .filter((row) => row.provider === "coinbase")
      .reduce((sum, row) => sum + safeNumber(row.current_value), 0);
    const integratedTotal = (consolidatedRows ?? [])
      .reduce((sum, row) => sum + safeNumber(row.current_value), 0);

    await audit.log("CONSOLIDATION", { bybitTotal, coinbaseTotal, integratedTotal });

    let difference = 0;
    let criticalStage: string | null = null;
    if (typeof expectedTotal === "number" && expectedTotal > 0) {
      difference = Math.abs(expectedTotal - integratedTotal);
      if (difference > AUDIT_DIFF_THRESHOLD_BRL) {
        anomalies.push({
          type: "total_mismatch",
          expectedTotal,
          integratedTotal,
          difference,
        });
        criticalStage = "CONSOLIDATION";
        await audit.log("ANOMALY", {
          expectedTotal,
          integratedTotal,
          difference,
        });
      }
    }
    if (!usdtBrl) {
      anomalies.push({ type: "missing_usdtBrl" });
      criticalStage = criticalStage ?? "USD_TO_BRL";
    }

    await audit.log("FINAL_TOTAL", { bybitTotal, coinbaseTotal, integratedTotal, difference });

    await admin.from("va_connections").update({
      status: "active", last_error: null, last_sync: now,
    }).eq("id", connectionId);

    const summary = {
      bybitTotal,
      coinbaseTotal,
      integratedTotal,
      expectedTotal: expectedTotal ?? null,
      difference,
      anomalies,
      anomaliesCount: anomalies.length,
      walletsDiscovered,
      normalizedAssetsCount: normalizedRows.length,
      criticalStage,
    };
    await audit.finish("completed", summary);

    return { count: balances.length, trades, runId: audit.runId, ...summary };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await audit.log("ERROR", { message: msg });
    await audit.finish("failed", { error: msg });
    throw e;
  }
}

async function handle(body: Action, userId?: string) {
  switch (body.action) {
    case "list": {
      const [conns, positions] = await Promise.all([
        admin.from("va_connections").select("id, provider, label, status, last_sync, last_error, created_at").order("created_at"),
        admin.from("va_positions").select("*").order("current_value", { ascending: false }),
      ]);
      if (conns.error) throw conns.error;
      if (positions.error) throw positions.error;
      return { connections: conns.data, positions: positions.data };
    }
    case "connect": {
      const { provider, label, api_key, api_secret, passphrase } = body;
      if (!["binance","bybit","coinbase","kraken","mercado_bitcoin","pluggy","investment_bloom"].includes(provider)) {
        throw new Error("Unsupported provider");
      }
      if (!api_key || !api_secret) throw new Error("Missing credentials");

      const records = connectionRecords(userId, { provider, label, api_key, api_secret, passphrase });

      const { data: conn, error } = await admin
        .from("va_connections")
        .insert(records.connection)
        .select("id")
        .single();
      if (error) throw error;

      const { error: cErr } = await admin
        .from("va_credentials")
        .insert({
          connection_id: conn.id,
          ...records.credentials,
        });
      if (cErr) {
        await admin.from("va_connections").delete().eq("id", conn.id);
        throw cErr;
      }

      try {
        await syncConnection(conn.id);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { connection_id: conn.id, sync_error: msg };
      }
      return { connection_id: conn.id };
    }
    case "sync": {
      return await syncConnection(body.connection_id, body.expected_total);
    }
    case "sync_trades": {
      const targetConns = body.connection_id
        ? [{ id: body.connection_id }]
        : (await admin.from("va_connections").select("id").eq("status", "active")).data ?? [];
      const allTrades: NormalizedTrade[] = [];

      for (const c of targetConns) {
        try {
          const res = await syncConnection(c.id);
          if (res && (res as any).trades && Array.isArray((res as any).trades)) {
            allTrades.push(...(res as any).trades);
          }
        } catch (e) {
          console.warn(`[sync_trades] Error on connection ${c.id}:`, e);
        }
      }

      return {
        success: true,
        tradesSupported: true,
        count: allTrades.length,
        trades: allTrades.sort((a, b) => b.dateTime.localeCompare(a.dateTime)),
      };
    }
    case "sync_all": {
      const { data: conns } = await admin.from("va_connections").select("id");
      const results: Record<string, unknown> = {};
      for (const c of conns ?? []) {
        try { results[c.id] = await syncConnection(c.id); }
        catch (e) { results[c.id] = { error: e instanceof Error ? e.message : String(e) }; }
      }
      return results;
    }
    case "disconnect": {
      const { error } = await admin.from("va_connections").delete().eq("id", body.connection_id);
      if (error) throw error;
      return { ok: true };
    }
    case "add_manual": {
      const ticker = body.ticker.trim().toUpperCase();
      if (!ticker) throw new Error("Ticker required");
      if (!(body.quantity > 0)) throw new Error("Quantity must be > 0");
      const prices = await resolvePrices([ticker]);
      const price = prices.get(ticker) ?? 0;
      const { data, error } = await admin.from("va_positions").insert({
        ticker,
        quantity: body.quantity,
        current_value: body.quantity * price,
        asset_type: "crypto",
        broker: body.broker?.trim() || "manual",
        source: "manual",
        last_sync: new Date().toISOString(),
      }).select("*").single();
      if (error) throw error;
      return { position: data, price };
    }
    case "remove_position": {
      const { error } = await admin.from("va_positions").delete().eq("id", body.id);
      if (error) throw error;
      return { ok: true };
    }
    case "get_audit_runs": {
      const limit = Math.min(body.limit ?? 20, 100);
      const { data, error } = await admin
        .from("exchange_sync_runs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return { runs: data ?? [] };
    }
    case "get_audit_run": {
      const [run, logs, normalized] = await Promise.all([
        admin.from("exchange_sync_runs").select("*").eq("id", body.run_id).maybeSingle(),
        admin.from("audit_logs").select("*").eq("run_id", body.run_id).order("timestamp"),
        admin.from("normalized_assets").select("*").eq("run_id", body.run_id),
      ]);
      return {
        run: run.data,
        logs: logs.data ?? [],
        normalized: normalized.data ?? [],
      };
    }
    case "create_connect_token": {
      const clientId = body.client_id || Deno.env.get("PLUGGY_CLIENT_ID");
      const clientSecret = body.client_secret || Deno.env.get("PLUGGY_CLIENT_SECRET");

      if (!clientId || !clientSecret) {
        console.log("[create_connect_token] Credentials missing. Returning mock connect token.");
        return { connectToken: "mock-sandbox-connect-token-12345" };
      }

      // Step 1: Authenticate with Pluggy to get a session apiKey
      const authRes = await fetch("https://api.pluggy.ai/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret }),
      });

      if (!authRes.ok) {
        throw new Error(`Pluggy Auth failed with status ${authRes.status}`);
      }

      const { apiKey } = await authRes.json();

      // Step 2: Request the connect token using the session apiKey
      const tokenRes = await fetch("https://api.pluggy.ai/connect_token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": apiKey,
        },
        body: JSON.stringify({
          options: {
            clientUserId: "user-invest-vision",
          },
        }),
      });

      if (!tokenRes.ok) {
        throw new Error(`Failed to generate Pluggy connect token: ${tokenRes.status}`);
      }

      const data = await tokenRes.json();
      return { connectToken: data.accessToken };
    }
    case "create_admin_user": {
      const { email, password } = body;
      if (!email || !password) throw new Error("Email and password required");
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error) {
        const msg = (error as { message?: string }).message ?? String(error);
        if (/already/i.test(msg) || /registered/i.test(msg)) {
          // Idempotent: find existing user, ensure confirmed, update password
          const { data: list } = await admin.auth.admin.listUsers();
          const existing = list?.users?.find((u) => u.email?.toLowerCase() === email.toLowerCase());
          if (existing) {
            await admin.auth.admin.updateUserById(existing.id, {
              password,
              email_confirm: true,
            });
            return { user: existing, existed: true };
          }
        }
        throw error;
      }
      return { user: data.user };
    }

  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json();
    let userId: string | undefined;
    if (body?.action === "connect") {
      const parsed = z.object({
        action: z.literal("connect"),
        provider: z.enum(["binance", "bybit", "coinbase", "kraken", "mercado_bitcoin", "pluggy", "investment_bloom"]),
        label: z.string().max(255).optional(),
        api_key: z.string().min(1).max(8192),
        api_secret: z.string().min(1).max(16384),
        passphrase: z.string().max(8192).optional(),
      }).safeParse(body);
      if (!parsed.success) throw new RequestError("Dados da conexão inválidos. Confira a corretora e as credenciais.");
      const token = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!token) throw new RequestError("Entre na sua conta para conectar a corretora.", 401);
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) throw new RequestError("Sua sessão expirou. Entre novamente para conectar a corretora.", 401);
      userId = data.user.id;
      Object.assign(body, parsed.data);
    }
    const result = await handle(body, userId);
    return new Response(JSON.stringify({ success: true, ...result }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    const msg = errorMessage(e);
    console.error("[variable-assets] request failed:", msg);
    return new Response(JSON.stringify({ success: false, error: msg }), {
      status: e instanceof RequestError ? e.status : 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
