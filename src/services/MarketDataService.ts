import { supabase } from "@/integrations/supabase/client";
import { FALLBACK_USD_BRL } from "@/config/marketDefaults";
import { CurrencyService } from "@/lib/fx";
import { ABTC11_HIGHEST_CLOSE } from "@/utils/portfolioProjections";

const CRYPTO_SYMBOLS = new Set([
  "BTC", "ETH", "SOL", "BNB", "ADA", "XRP", "DOGE", "LINK",
  "AVAX", "DOT", "MATIC", "POL", "LTC", "UNI", "NEAR", "APT", "SUI",
]);

const FIREBASE_FUNCTION_URL = import.meta.env.VITE_FIREBASE_FUNCTION_URL || "";

export interface QuoteDetails {
  price: number;
  currency?: string;
  name?: string;
}

export interface SymbolSearchResult {
  symbol: string;
  name?: string;
  exchange?: string;
  type?: string;
}

export class MarketDataService {
  private static normalizeYahooSymbol(symbol: string): string {
    const sym = symbol.toUpperCase().trim();
    const cryptos = ["BTC", "ETH", "USDT", "USDC", "SOL", "ADA", "XRP", "DOT", "DOGE", "LINK", "UNI", "MATIC", "AVAX", "LTC"];
    if (cryptos.includes(sym)) {
      return `${sym}-USD`;
    }
    const b3Ticker = sym.replace(/(?:\.SA|-SA)$/, "");
    if (/^[A-Z]{4}\d{1,2}$/.test(b3Ticker)) {
      return `${b3Ticker}.SA`;
    }
    return symbol.replace(/\.(?!SA$)/i, "-");
  }

  /**
   * Internal helper to retrieve the USD-BRL FX rate and quotes for a set of symbols.
   * If the Firebase Cloud Function is configured, it calls it. Otherwise, it uses the fallback.
   */
  private static async fetchFromBackend(symbols: string[]): Promise<{ usdbrl: number; quotes: Record<string, number> }> {
    if (FIREBASE_FUNCTION_URL) {
      try {
        const response = await fetch(FIREBASE_FUNCTION_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ symbols }),
        });

        if (response.ok) {
          const data = await response.json();
          if (typeof data.usdbrl === "number" && data.quotes) {
            // Log according to spec (since the function returned, log on client console too)
            console.log({
              usdbrl: data.usdbrl,
              source: 'AwesomeAPI'
            });

            for (const sym of Object.keys(data.quotes)) {
              console.log({
                symbol: sym,
                marketPrice: data.quotes[sym],
                source: 'Yahoo Finance'
              });
            }

            return {
              usdbrl: data.usdbrl,
              quotes: data.quotes
            };
          }
        }
      } catch (err) {
        console.warn("Failed to call Firebase Function getPortfolioMarketData, using client-side fallback:", err);
      }
    }

    // Fallback: Fetch directly from AwesomeAPI and Supabase edge function
    return this.fetchFallback(symbols);
  }

  private static async fetchFallback(symbols: string[]): Promise<{ usdbrl: number; quotes: Record<string, number> }> {
    const quotes: Record<string, number> = {};
    let usdbrl = 0;

    // Fetch USD-BRL from AwesomeAPI
    try {
      const fxRes = await fetch("https://economia.awesomeapi.com.br/json/last/USD-BRL");
      if (fxRes.ok) {
        const fxData = await fxRes.json();
        usdbrl = Number(fxData?.USDBRL?.bid || fxData?.USDBRL?.ask);
        if (Number.isFinite(usdbrl) && usdbrl > 0) {
          console.log({
            usdbrl,
            source: 'AwesomeAPI'
          });
        }
      }
    } catch (e) {
      console.error("Fallback error fetching USD-BRL:", e);
    }

    if (!Number.isFinite(usdbrl) || usdbrl <= 0) {
      try {
        const backupFx = await CurrencyService.getUsdBrl();
        if (Number.isFinite(backupFx) && backupFx > 0) {
          usdbrl = backupFx;
        }
      } catch {}
    }

    if (!Number.isFinite(usdbrl) || usdbrl <= 0) {
      usdbrl = FALLBACK_USD_BRL;
    }

    // Fetch quotes sequentially/in parallel using Supabase edge function with CORS proxy direct fallback
    if (symbols.length > 0) {
      await Promise.all(
        symbols.map(async (symbol) => {
          const sym = symbol.toUpperCase().trim();
          if (sym === "USDT" || sym === "USDC") {
            quotes[sym] = 1.0;
            return;
          }

          if (CRYPTO_SYMBOLS.has(sym)) {
            try {
              const bRes = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}USDT`);
              if (bRes.ok) {
                const bData = await bRes.json();
                const price = Number(bData?.price);
                if (Number.isFinite(price) && price > 0) {
                  quotes[sym] = price;
                  console.log({ symbol: sym, marketPrice: price, source: "Binance API" });
                  return;
                }
              }
            } catch (err) {
              console.warn(`[MarketDataService] Binance direct fetch failed for ${sym}:`, err);
            }

            try {
              const cRes = await fetch(`https://api.coinbase.com/v2/prices/${sym}-USD/spot`);
              if (cRes.ok) {
                const cData = await cRes.json();
                const price = Number(cData?.data?.amount);
                if (Number.isFinite(price) && price > 0) {
                  quotes[sym] = price;
                  console.log({ symbol: sym, marketPrice: price, source: "Coinbase API" });
                  return;
                }
              }
            } catch (err) {
              console.warn(`[MarketDataService] Coinbase direct fetch failed for ${sym}:`, err);
            }
          }
          try {
            const normSymbol = this.normalizeYahooSymbol(symbol);
            const isCrypto = CRYPTO_SYMBOLS.has(sym) || normSymbol.endsWith("-USD");
            const { data, error } = await supabase.functions.invoke("asset-quote", {
              body: { action: "quote", symbol: normSymbol, provider: "yahoo", type: isCrypto ? "crypto" : "stock" },
            });
            if (error) throw error;
            const price = Number(data?.result?.price);
            if (Number.isFinite(price) && price > 0) {
              quotes[symbol.toUpperCase()] = price;
              console.log({
                symbol: symbol.toUpperCase(),
                marketPrice: price,
                source: 'Yahoo Finance'
              });
              return;
            }
          } catch (e) {
            console.warn(`Supabase edge function fallback failed for ${symbol}:`, e);
          }

          // Direct browser fallback via public CORS proxy
          try {
            const yahooSymbol = this.normalizeYahooSymbol(symbol);
            const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=1d`;
            const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`;
            const res = await fetch(proxyUrl);
            if (res.ok) {
              const json = await res.json();
              const price = Number(json?.chart?.result?.[0]?.meta?.regularMarketPrice);
              if (Number.isFinite(price) && price > 0) {
                quotes[symbol.toUpperCase()] = price;
                console.log({
                  symbol: symbol.toUpperCase(),
                  marketPrice: price,
                  source: 'Yahoo Finance (Direct CORS Proxy)'
                });
              }
            }
          } catch (err) {
            console.error(`Direct CORS proxy fallback failed for ${symbol}:`, err);
          }
        })
      );
    }

    return { usdbrl, quotes };
  }

  /**
   * Fetches real-time price and details (currency, name) for a single symbol.
   */
  static async getQuoteDetails(symbol: string, provider: string = "auto"): Promise<QuoteDetails | null> {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return null;
    
    const prov = provider.toLowerCase();

    if (sym === "USDT" || sym === "USDC") {
      return { price: 1.0, currency: "USD", name: sym === "USDT" ? "Tether USD" : "USD Coin" };
    }

    if (CRYPTO_SYMBOLS.has(sym)) {
      try {
        const bRes = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}USDT`);
        if (bRes.ok) {
          const bData = await bRes.json();
          const p = Number(bData?.price);
          if (Number.isFinite(p) && p > 0) {
            return { price: p, currency: "USD", name: sym };
          }
        }
      } catch {}
      try {
        const cRes = await fetch(`https://api.coinbase.com/v2/prices/${sym}-USD/spot`);
        if (cRes.ok) {
          const cData = await cRes.json();
          const p = Number(cData?.data?.amount);
          if (Number.isFinite(p) && p > 0) {
            return { price: p, currency: "USD", name: sym };
          }
        }
      } catch {}
    }

    // If auto or yahoo, try direct Yahoo Finance CORS proxy first to bypass broken/outdated edge functions
    if (prov === "yahoo" || prov === "auto") {
      try {
        const yahooSymbol = this.normalizeYahooSymbol(sym);
        const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=1d`;
        const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`;
        const res = await fetch(proxyUrl);
        if (res.ok) {
          const json = await res.json();
          const meta = json?.chart?.result?.[0]?.meta;
          if (meta?.regularMarketPrice) {
            return {
              price: Number(meta.regularMarketPrice),
              currency: meta.currency || 'USD',
              name: meta.longName || meta.shortName || sym,
            };
          }
        }
      } catch (err) {
        console.warn(`Direct CORS proxy getQuoteDetails failed for ${sym}, falling back to edge function:`, err);
      }
    }

    // Try the Supabase edge function (for brapi, coingecko, or as fallback for auto)
    try {
      const normSymbol = (prov === "yahoo" || prov === "auto") ? this.normalizeYahooSymbol(sym) : sym;
      const isCrypto = CRYPTO_SYMBOLS.has(sym) || normSymbol.endsWith("-USD");
      const { data, error } = await supabase.functions.invoke("asset-quote", {
        body: { action: "quote", symbol: normSymbol, provider, type: isCrypto ? "crypto" : "stock" },
      });
      if (error) throw error;
      const result = data?.result;
      if (result && result.price && result.price > 0) {
        // If we got a coingecko fallback for a stock symbol in auto mode, ignore it
        const isCoingeckoFallbackForStock = prov === "auto" && 
          result.provider === "coingecko" && 
          (result.name?.toLowerCase().includes("tokenized") || result.currency === "BRL" && !["BTC", "ETH", "USDT", "USDC", "SOL"].includes(sym));
        
        if (!isCoingeckoFallbackForStock) {
          return {
            price: Number(result.price) || 0,
            currency: result.currency,
            name: result.name,
          };
        }
      }
    } catch (e) {
      console.warn(`Supabase edge function getQuoteDetails failed for ${sym}:`, e);
    }

    // Direct browser fallback using CORS proxy (if we didn't try it already or if it's the last resort)
    if (prov !== "yahoo" && prov !== "auto") {
      try {
        const yahooSymbol = this.normalizeYahooSymbol(sym);
        const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=1d`;
        const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`;
        const res = await fetch(proxyUrl);
        if (res.ok) {
          const json = await res.json();
          const meta = json?.chart?.result?.[0]?.meta;
          if (meta?.regularMarketPrice) {
            return {
              price: Number(meta.regularMarketPrice),
              currency: meta.currency || 'USD',
              name: meta.longName || meta.shortName || sym,
            };
          }
        }
      } catch (err) {
        console.error(`Direct CORS proxy getQuoteDetails final fallback failed for ${sym}:`, err);
      }
    }
    return null;
  }

  /**
   * Searches symbol suggestions from the edge function.
   */
  static async searchSymbols(query: string): Promise<SymbolSearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    try {
      const { data, error } = await supabase.functions.invoke("asset-quote", {
        body: { action: "search", query: q },
      });
      if (!error && data?.results && data.results.length > 0) {
        return data.results;
      }
    } catch (e) {
      console.warn(`Supabase edge function search failed for ${q}:`, e);
    }

    // Direct browser fallback using CORS proxy for search
    try {
      const targetUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8`;
      const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`;
      const res = await fetch(proxyUrl);
      if (res.ok) {
        const j = await res.json();
        return (j?.quotes || []).map((q: any) => ({
          symbol: q.symbol,
          name: q.shortname || q.longname,
          exchange: q.exchange,
          type: q.quoteType,
        }));
      }
    } catch (err) {
      console.error(`Direct CORS proxy search failed:`, err);
    }
    return [];
  }

  /**
   * Fetches real-time price for a single symbol.
   */
  static async getQuote(symbol: string): Promise<number> {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return 0;
    const res = await this.fetchFromBackend([sym]);
    return res.quotes[sym] || 0;
  }

  /**
   * Fetches real-time prices for multiple symbols.
   */
  static async getMultipleQuotes(symbols: string[]): Promise<Record<string, number>> {
    const uniqueSymbols = Array.from(new Set(symbols.map(s => s.trim().toUpperCase()).filter(Boolean)));
    if (uniqueSymbols.length === 0) return {};
    const res = await this.fetchFromBackend(uniqueSymbols);
    return res.quotes;
  }

  /**
   * Fetches USD-BRL exchange rate.
   */
  static async getUsdBrl(): Promise<number> {
    const res = await this.fetchFromBackend([]);
    return res.usdbrl;
  }

  /**
   * Dynamic market API peak fetcher (All-Time High / ATH & 52-week High from Yahoo Finance & Crypto APIs)
   */
  static async getPeakQuotes(symbols: string[]): Promise<Record<string, { currentPrice: number; peakPrice: number; currency: string }>> {
    const knownAthMap: Record<string, number> = {
      "BTC": 126198.07,
      "BTC-USD": 126198.07,
      "BITCOIN": 126198.07,
      "ETH": 4953.73,
      "ETH-USD": 4953.73,
      "ETHEREUM": 4953.73,
      "SOL": 294.33,
      "SOL-USD": 294.33,
      "USDT": 1.0,
      "USDC": 1.0,
      "TSLA": 498.83,
      "GOOGL": 408.61,
      "GOOG": 408.61,
      "META": 796.25,
      "AMD": 584.73,
      "IONQ": 84.64,
      "BRK-B": 542.07,
      "BRK.B": 542.07,
      "RGTI": 58.15,
      "NVDA": 140.76,
    };

    const quotes: Record<string, { currentPrice: number; peakPrice: number; currency: string }> = {};
    const uniqueSymbols = Array.from(new Set(symbols.map(s => s.trim().toUpperCase()).filter(Boolean)));
    if (uniqueSymbols.length === 0) return quotes;

    await Promise.all(
      uniqueSymbols.map(async (symbol) => {
        const upperSym = symbol.toUpperCase();
        const yahooSymbol = this.normalizeYahooSymbol(symbol);
        const knownAth = knownAthMap[upperSym] || knownAthMap[yahooSymbol.toUpperCase()] || 0;

        if (CRYPTO_SYMBOLS.has(upperSym) || upperSym === "USDT" || upperSym === "USDC") {
          const spot = upperSym === "USDT" || upperSym === "USDC" ? 1.0 : await this.getQuote(upperSym);
          if (spot > 0) {
            quotes[upperSym] = {
              currentPrice: spot,
              peakPrice: Math.max(spot, knownAth),
              currency: "USD",
            };
            return;
          }
        }

        const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=max`;
        const proxies = [
          `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
          `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`,
        ];
        for (const proxyUrl of proxies) {
          try {
            const res = await fetch(proxyUrl);
            if (res.ok) {
              const json = await res.json();
              const result = json?.chart?.result?.[0];
              const meta = result?.meta;
              if (meta && meta.regularMarketPrice) {
                const currentPrice = Number(meta.regularMarketPrice) || 0;
                const fiftyTwoWeekHigh = Number(meta.fiftyTwoWeekHigh) || 0;
                const highs: (number | null)[] = result?.indicators?.quote?.[0]?.high || [];
                let maxChartHigh = 0;
                for (const h of highs) {
                  if (h && h > maxChartHigh) maxChartHigh = h;
                }
                const peakPrice = yahooSymbol === "ABTC11.SA"
                  ? ABTC11_HIGHEST_CLOSE
                  : Math.max(currentPrice, fiftyTwoWeekHigh, maxChartHigh, knownAth);
                quotes[upperSym] = {
                  currentPrice,
                  peakPrice,
                  currency: meta.currency || "USD",
                };
                return;
              }
            }
          } catch (err) {
            console.warn(`Peak proxy fallback failed for ${symbol}:`, err);
          }
        }

        try {
          const isCrypto = CRYPTO_SYMBOLS.has(upperSym) || yahooSymbol.endsWith("-USD");
          const { data, error } = await supabase.functions.invoke("asset-quote", {
            body: { action: "quote", symbol: yahooSymbol, provider: "yahoo", type: isCrypto ? "crypto" : "stock" },
          });
          const p = Number(data?.result?.price);
          if (!error && Number.isFinite(p) && p > 0) {
            quotes[upperSym] = {
              currentPrice: p,
              peakPrice: yahooSymbol === "ABTC11.SA" ? ABTC11_HIGHEST_CLOSE : Math.max(p, knownAth),
              currency: data?.result?.currency || "USD",
            };
          }
        } catch (err) {
          console.warn(`Failed to fetch dynamic peak quote for ${symbol}:`, err);
        }
      })
    );

    return quotes;
  }
}
