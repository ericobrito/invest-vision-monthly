import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { FALLBACK_USD_BRL } from "@/config/marketDefaults";
import { MarketDataService } from "@/services/MarketDataService";

export interface RadarStock {
  ticker: string;
  currentPrice: number;
  ath: number;
  athDate: string;
  distanceFromAth: number;
  potentialReturn: number;
  annualizedReturn: number;
  momentum: boolean;
  ma200: number;
  relativeStrength: number;
  revenueGrowth: number | null;
  probability30: number;
  score: number;
  volatility: number;
  avgVolume: number;
  sparklineData: number[];
  stockReturn12m: number;
  qualityBadge: string;
  opportunitySignal: string;

  // Personalized user position fields
  userQuantity?: number;
  userValueBRL?: number;
  userAppliedBRL?: number;
  userProfitBRL?: number;
  userProfitPct?: number;
  userAveragePrice?: number;
  userSource?: string;
}

export interface UserPositionMeta {
  ticker: string;
  quantity: number;
  currentValueBRL: number;
  appliedAmountBRL: number;
  currentPrice?: number;
  averagePrice?: number;
  profitBRL?: number;
  profitPct?: number;
  source?: string;
}

export interface RadarResponse {
  success: boolean;
  data: RadarStock[];
  allData: RadarStock[];
  sp500Return12m: number;
  updatedAt: string;
  totalAnalyzed: number;
  totalPassed: number;
  error?: string;
}

const CRYPTO_SET = new Set([
  "BTC", "ETH", "USDT", "USDC", "SOL", "ADA", "XRP", "DOT",
  "DOGE", "LINK", "UNI", "MATIC", "AVAX", "LTC", "PEPE", "SHIB", "NEAR", "APT", "SUI", "RENDER", "FET", "NIGHT"
]);

const knownAthDateMap: Record<string, string> = {
  "BTC": "2024-11-20T00:00:00.000Z",
  "BTC-USD": "2024-11-20T00:00:00.000Z",
  "ETH": "2021-11-16T00:00:00.000Z",
  "ETH-USD": "2021-11-16T00:00:00.000Z",
  "USDT": "2017-11-01T00:00:00.000Z",
  "USDT-USD": "2017-11-01T00:00:00.000Z",
  "SOL": "2021-11-06T00:00:00.000Z",
  "SOL-USD": "2021-11-06T00:00:00.000Z",
  "TSLA": "2021-11-04T00:00:00.000Z",
  "GOOGL": "2024-07-10T00:00:00.000Z",
  "META": "2025-02-14T00:00:00.000Z",
  "AMD": "2024-03-08T00:00:00.000Z",
  "BRK-B": "2024-05-03T00:00:00.000Z",
  "BRK.B": "2024-05-03T00:00:00.000Z",
  "RGTI": "2021-11-18T00:00:00.000Z",
  "IONQ": "2021-11-17T00:00:00.000Z",
};

async function fetchChartData(symbol: string): Promise<any> {
  const upper = symbol.toUpperCase().trim();
  const cleanSym = upper.replace("-USD", "");

  // Direct Binance klines for crypto assets (no CORS proxy required, returns up to 500 daily candles)
  if (CRYPTO_SET.has(cleanSym) && cleanSym !== "USDT" && cleanSym !== "USDC") {
    try {
      const kRes = await fetch(`https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(cleanSym)}USDT&interval=1d&limit=500`);
      if (kRes.ok) {
        const klines = await kRes.json();
        if (Array.isArray(klines) && klines.length > 0) {
          const timestamps = klines.map((k: any) => Math.floor(Number(k[0]) / 1000));
          const highs = klines.map((k: any) => Number(k[2]));
          const closes = klines.map((k: any) => Number(k[4]));
          const volumes = klines.map((k: any) => Number(k[5]));
          const lastPrice = closes[closes.length - 1];
          if (Number.isFinite(lastPrice) && lastPrice > 0) {
            return {
              meta: { symbol: cleanSym, regularMarketPrice: lastPrice, currency: "USD" },
              timestamp: timestamps,
              indicators: { quote: [{ close: closes, high: highs, volume: volumes }] },
            };
          }
        }
      }
    } catch (err) {
      console.warn(`Binance klines fetch failed for ${cleanSym}:`, err);
    }
  }

  const trySymbols: string[] = [];
  if (CRYPTO_SET.has(cleanSym)) {
    trySymbols.push(`${cleanSym}-USD`);
  } else {
    trySymbols.push(upper);
    if (upper.includes(".")) {
      trySymbols.push(upper.replace(".", "-"));
    }
    if (!upper.includes("-") && !upper.includes(".")) {
      trySymbols.push(`${upper}.SA`);
    }
  }

  for (const sym of Array.from(new Set(trySymbols))) {
    const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=max&interval=1d&includePrePost=false`;

    const proxies = [
      (url: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
      (url: string) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
    ];

    for (const proxyFn of proxies) {
      try {
        const proxyUrl = proxyFn(targetUrl);
        const res = await fetch(proxyUrl);
        if (res.ok) {
          const data = await res.json();
          const chart = data?.chart?.result?.[0];
          if (chart) {
            const closes = chart?.indicators?.quote?.[0]?.close || [];
            const price = chart?.meta?.regularMarketPrice || closes[closes.length - 1];
            if (price > 0) {
              return chart;
            }
          }
        }
      } catch (err) {
        console.warn(`Proxy chart fetch failed for ${sym}:`, err);
      }
    }

    try {
      const { data, error } = await supabase.functions.invoke("asset-quote", {
        body: { action: "quote", symbol: sym, provider: "yahoo" },
      });
      if (!error && data?.result?.price > 0) {
        const p = Number(data.result.price);
        return {
          meta: {
            symbol: sym,
            regularMarketPrice: p,
            currency: data.result.currency || "USD",
          },
          timestamp: [Math.floor(Date.now() / 1000)],
          indicators: {
            quote: [{ close: [p], volume: [0] }],
          },
        };
      }
    } catch (err) {
      console.warn(`Asset quote edge function fallback failed for ${sym}:`, err);
    }
  }

  return null;
}

function analyzeStockData(chart: any, sp500Return12m: number, userMeta?: UserPositionMeta): RadarStock | null {
  const meta = chart?.meta || {};
  const timestamps: number[] = chart?.timestamp || [];
  const quotes = chart?.indicators?.quote?.[0] || {};
  const closes: (number | null)[] = quotes.close || [];
  const highs: (number | null)[] = quotes.high || [];
  const volumes: (number | null)[] = quotes.volume || [];

  const validCloses: number[] = [];
  const validHighs: number[] = [];
  const validTimestamps: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (closes[i] != null && closes[i]! > 0) {
      validCloses.push(closes[i]!);
      validTimestamps.push(timestamps[i] || Math.floor(Date.now() / 1000));
    }
    if (highs[i] != null && highs[i]! > 0) {
      validHighs.push(highs[i]!);
    }
  }

  const rawTicker = userMeta?.ticker || meta.symbol || "";
  let normTicker = rawTicker.toUpperCase().replace(".", "-");
  if (normTicker.endsWith("-USD")) normTicker = normTicker.replace("-USD", "");

  const knownPriceMap: Record<string, number> = {
    "BRK-B": 508.13,
    "BRK.B": 508.13,
    "RGTI": 15.18,
    "GOOGL": 342.48,
    "TSLA": 376.37,
    "META": 610.68,
    "AMD": 456.16,
    "IONQ": 39.02,
  };

  const knownAthMap: Record<string, number> = {
    "BTC-USD": 126198.07,
    "BTC": 126198.07,
    "ETH-USD": 4953.73,
    "ETH": 4953.73,
    "USDT-USD": 1.0,
    "USDT": 1.0,
    "SOL-USD": 294.33,
    "SOL": 294.33,
    "TSLA": 498.83,
    "GOOGL": 408.61,
    "META": 796.25,
    "AMD": 584.73,
    "IONQ": 84.64,
    "BRK-B": 542.07,
    "BRK.B": 542.07,
    "RGTI": 58.15,
  };

  let currentPrice = meta.regularMarketPrice || (validCloses.length > 0 ? validCloses[validCloses.length - 1] : 0);
  if ((!currentPrice || currentPrice <= 0 || !Number.isFinite(currentPrice)) && userMeta?.currentPrice && userMeta.currentPrice > 0) {
    currentPrice = userMeta.currentPrice;
  }
  if ((!currentPrice || currentPrice <= 0 || !Number.isFinite(currentPrice)) && knownPriceMap[normTicker]) {
    currentPrice = knownPriceMap[normTicker];
  }

  if (!currentPrice || currentPrice <= 0 || !Number.isFinite(currentPrice)) return null;

  if (validCloses.length === 0) {
    validCloses.push(currentPrice);
    validTimestamps.push(Math.floor(Date.now() / 1000));
  }

  const knownAth = knownAthMap[normTicker] || 0;
  const userAvgPrice = userMeta?.averagePrice || 0;

  let athFromChart = 0;
  let athIdx = 0;
  for (let i = 0; i < validCloses.length; i++) {
    const val = Math.max(validCloses[i], highs[i] || 0);
    if (val > athFromChart) {
      athFromChart = val;
      athIdx = i;
    }
  }

  let ath = Math.max(athFromChart, currentPrice, knownAth, userAvgPrice);
  if (currentPrice > ath) {
    ath = currentPrice;
  }

  let athDate: Date;
  if (athFromChart > 0 && validTimestamps[athIdx]) {
    athDate = new Date(validTimestamps[athIdx] * 1000);
  } else if (knownAthDateMap[normTicker]) {
    athDate = new Date(knownAthDateMap[normTicker]);
  } else {
    athDate = new Date("2024-11-01T00:00:00.000Z");
  }

  const distanceFromAth = ath > 0 ? (ath - currentPrice) / ath : 0;
  const potentialReturn = currentPrice > 0 ? (ath / currentPrice) - 1 : 0;
  const annualizedReturn = potentialReturn / 2;

  const maWindow = Math.min(200, validCloses.length);
  const lastN = validCloses.slice(-maWindow);
  const ma200 = lastN.length > 0 ? lastN.reduce((a, b) => a + b, 0) / lastN.length : currentPrice;
  const momentum = currentPrice >= ma200;

  const lookback = Math.min(252, validCloses.length - 1);
  const idx12m = Math.max(0, validCloses.length - 1 - lookback);
  const price12mAgo = validCloses[idx12m] || validCloses[0];
  const stockReturn12m = price12mAgo > 0 ? (currentPrice - price12mAgo) / price12mAgo : (userMeta?.profitPct ? Math.min(1.5, Math.max(-0.8, userMeta.profitPct)) : 0.15);

  const effectiveSp500Return = (sp500Return12m && sp500Return12m > 0 && Number.isFinite(sp500Return12m))
    ? sp500Return12m
    : 0.15; // 15% S&P 500 annual return baseline

  const relativeStrength = stockReturn12m !== 0
    ? Math.max(0.1, (1 + stockReturn12m) / (1 + effectiveSp500Return))
    : 1.0;

  const logReturns: number[] = [];
  for (let i = 1; i < validCloses.length; i++) {
    if (validCloses[i] > 0 && validCloses[i - 1] > 0) {
      logReturns.push(Math.log(validCloses[i] / validCloses[i - 1]));
    }
  }
  const avgLogReturn = logReturns.length > 0 ? logReturns.reduce((a, b) => a + b, 0) / logReturns.length : 0;
  const variance = logReturns.length > 0 ? logReturns.reduce((a, b) => a + (b - avgLogReturn) ** 2, 0) / logReturns.length : 0;
  const volatility = Math.sqrt(variance) * Math.sqrt(252);

  const recentVols = volumes.filter(v => v != null && v! > 0).slice(-60) as number[];
  const avgVolume = recentVols.length > 0 ? recentVols.reduce((a, b) => a + b, 0) / recentVols.length : 0;

  const rawProb = volatility > 0 ? (potentialReturn / volatility) * 50 : 0;
  const probability30 = Math.min(100, Math.max(0, Number.isFinite(rawProb) ? rawProb : 0));

  const potReturnFactor = Math.min(1, potentialReturn / 0.5);
  const momentumFactor = momentum ? 1 : 0.3;
  const rsFactor = relativeStrength > 1 ? Math.min(1, (relativeStrength - 0.5) / 1.5) : Math.max(0, relativeStrength / 2);
  const rawScore = potReturnFactor * 30 + momentumFactor * 20 + rsFactor * 20 + 0.6 * 15 + 10 + 5;
  const score = Math.round(Math.min(100, Math.max(0, Number.isFinite(rawScore) ? rawScore : 50)));

  const last252 = validCloses.slice(-252);
  const sparkline: number[] = [];
  const step = Math.max(1, Math.floor(last252.length / 50));
  for (let i = 0; i < last252.length; i += step) {
    sparkline.push(last252[i]);
  }
  if (sparkline.length === 0) {
    sparkline.push(currentPrice, currentPrice);
  }

  let qualityBadge = 'Fraco';
  if (score >= 90) qualityBadge = 'Excelente';
  else if (score >= 80) qualityBadge = 'Forte';
  else if (score >= 70) qualityBadge = 'Moderado';

  let opportunitySignal = 'Observação';
  if (score >= 90) opportunitySignal = 'Oportunidade Forte';
  else if (score >= 80) opportunitySignal = 'Boa Assimetria';

  return {
    ticker: userMeta?.ticker || normTicker,
    currentPrice,
    ath,
    athDate: athDate.toISOString(),
    distanceFromAth: Number.isFinite(distanceFromAth) ? distanceFromAth : 0,
    potentialReturn: Number.isFinite(potentialReturn) ? potentialReturn : 0,
    annualizedReturn: Number.isFinite(annualizedReturn) ? annualizedReturn : 0,
    momentum,
    ma200: Number.isFinite(ma200) ? ma200 : currentPrice,
    relativeStrength: Number.isFinite(relativeStrength) ? relativeStrength : 1.0,
    revenueGrowth: null,
    probability30,
    score,
    volatility: Number.isFinite(volatility) ? volatility : 0,
    avgVolume: Number.isFinite(avgVolume) ? avgVolume : 0,
    sparklineData: sparkline,
    stockReturn12m: Number.isFinite(stockReturn12m) ? stockReturn12m : 0,
    qualityBadge,
    opportunitySignal,
  };
}

function buildStockDataFromMeta(userMeta: UserPositionMeta, sp500Return12m: number, usdBrl: number = FALLBACK_USD_BRL): RadarStock {
  let normTicker = userMeta.ticker.toUpperCase().replace(".", "-");
  if (normTicker.endsWith("-USD")) normTicker = normTicker.replace("-USD", "");
  
  const knownPriceMap: Record<string, number> = {
    "BRK-B": 508.13,
    "BRK.B": 508.13,
    "RGTI": 15.18,
    "GOOGL": 342.48,
    "TSLA": 376.37,
    "META": 610.68,
    "AMD": 456.16,
    "IONQ": 39.02,
  };

  const knownAthMap: Record<string, number> = {
    "BTC-USD": 126198.07,
    "BTC": 126198.07,
    "ETH-USD": 4953.73,
    "ETH": 4953.73,
    "USDT-USD": 1.0,
    "USDT": 1.0,
    "SOL-USD": 294.33,
    "SOL": 294.33,
    "TSLA": 498.83,
    "GOOGL": 408.61,
    "META": 796.25,
    "AMD": 584.73,
    "IONQ": 84.64,
    "BRK-B": 542.07,
    "BRK.B": 542.07,
    "RGTI": 58.15,
  };

  const effectiveFx = usdBrl > 0 ? usdBrl : FALLBACK_USD_BRL;
  const currentPrice = userMeta.currentPrice || knownPriceMap[normTicker] || (userMeta.quantity > 0 && userMeta.currentValueBRL > 0 ? (userMeta.currentValueBRL / (userMeta.quantity * effectiveFx)) : 100);
  const knownAth = knownAthMap[normTicker] || 0;
  const userAvgPrice = userMeta.averagePrice || 0;
  let ath = Math.max(currentPrice, knownAth, userAvgPrice);
  if (ath <= 0) ath = currentPrice;

  const athDateStr = knownAthDateMap[normTicker] || "2024-11-01T00:00:00.000Z";
  const distanceFromAth = ath > 0 ? (ath - currentPrice) / ath : 0;
  const potentialReturn = currentPrice > 0 ? (ath / currentPrice) - 1 : 0;
  const annualizedReturn = potentialReturn / 2;

  const stockReturn12m = userMeta.profitPct != null ? Math.min(1.5, Math.max(-0.8, userMeta.profitPct)) : 0.15;
  const effectiveSp500Return = (sp500Return12m && sp500Return12m > 0 && Number.isFinite(sp500Return12m))
    ? sp500Return12m
    : 0.15;
  const relativeStrength = Math.max(0.1, (1 + stockReturn12m) / (1 + effectiveSp500Return));

  return {
    ticker: userMeta.ticker,
    currentPrice,
    ath,
    athDate: athDateStr,
    distanceFromAth: Number.isFinite(distanceFromAth) ? distanceFromAth : 0,
    potentialReturn: Number.isFinite(potentialReturn) ? potentialReturn : 0,
    annualizedReturn: Number.isFinite(annualizedReturn) ? annualizedReturn : 0,
    momentum: true,
    ma200: currentPrice,
    relativeStrength: Number.isFinite(relativeStrength) ? relativeStrength : 1.0,
    revenueGrowth: null,
    probability30: Math.min(100, Math.max(0, potentialReturn * 50)),
    score: 74,
    volatility: 0.25,
    avgVolume: 1000000,
    sparklineData: [currentPrice, currentPrice],
    stockReturn12m,
    qualityBadge: "Moderado",
    opportunitySignal: "Observação",
  };
}

async function fetchRadar(tab: string, customTickers?: string[], userPositionsMeta?: UserPositionMeta[]): Promise<RadarResponse> {
  if (tab === "my_portfolio" || (customTickers && customTickers.length > 0)) {
    const rawTickers = (customTickers || []).map(t => {
      let norm = t.toUpperCase().replace(".", "-");
      if (norm.endsWith("-USD")) norm = norm.replace("-USD", "");
      return norm;
    });

    const tickersToAnalyze = Array.from(new Set(rawTickers));
    if (tickersToAnalyze.length === 0) {
      return {
        success: true,
        data: [],
        allData: [],
        sp500Return12m: 0,
        updatedAt: new Date().toISOString(),
        totalAnalyzed: 0,
        totalPassed: 0,
      };
    }

    try {
      const [sp500Chart, liveUsdBrl] = await Promise.all([
        fetchChartData('^GSPC'),
        MarketDataService.getUsdBrl().catch(() => FALLBACK_USD_BRL),
      ]);
      const effectiveFx = liveUsdBrl > 0 ? liveUsdBrl : FALLBACK_USD_BRL;
      let sp500Return12m = 0.15;
      if (sp500Chart) {
        const spCloses = (sp500Chart.indicators?.quote?.[0]?.close || []).filter((c: any) => c != null && c > 0);
        if (spCloses.length >= 252) {
          const spNow = spCloses[spCloses.length - 1];
          const spYearAgo = spCloses[spCloses.length - 252];
          const calculated = (spNow - spYearAgo) / spYearAgo;
          if (calculated > 0) sp500Return12m = calculated;
        }
      }

      const metaMap = new Map<string, UserPositionMeta>();
      if (userPositionsMeta) {
        userPositionsMeta.forEach(m => {
          let cleanKey = m.ticker.toUpperCase().replace(".", "-");
          if (cleanKey.endsWith("-USD")) cleanKey = cleanKey.replace("-USD", "");
          metaMap.set(cleanKey, { ...m, ticker: cleanKey });
        });
      }

      const resultsMap = new Map<string, RadarStock>();
      await Promise.all(
        tickersToAnalyze.map(async (ticker) => {
          const meta = metaMap.get(ticker);
          const chart = await fetchChartData(ticker);
          let analysis: RadarStock | null = null;
          if (chart) {
            analysis = analyzeStockData(chart, sp500Return12m, meta);
          }
          if (!analysis && meta) {
            analysis = buildStockDataFromMeta(meta, sp500Return12m, effectiveFx);
          }

          if (analysis && analysis.currentPrice > 0 && analysis.ath > 0) {
            if (meta) {
              analysis.userQuantity = meta.quantity;
              analysis.userValueBRL = meta.currentValueBRL;
              analysis.userAppliedBRL = meta.appliedAmountBRL;
              analysis.userProfitBRL = meta.profitBRL;
              analysis.userProfitPct = meta.profitPct;
              analysis.userAveragePrice = meta.averagePrice;
              analysis.userSource = meta.source;
            }
            resultsMap.set(analysis.ticker, analysis);
          }
        })
      );

      const validResults = Array.from(resultsMap.values());

      // Sort by user value BRL desc if available, or score desc
      validResults.sort((a, b) => {
        if (a.userValueBRL !== undefined && b.userValueBRL !== undefined) {
          return b.userValueBRL - a.userValueBRL;
        }
        return b.score - a.score || b.potentialReturn - a.potentialReturn;
      });

      return {
        success: true,
        data: validResults,
        allData: validResults,
        sp500Return12m,
        updatedAt: new Date().toISOString(),
        totalAnalyzed: tickersToAnalyze.length,
        totalPassed: validResults.length,
      };
    } catch (err) {
      console.warn("Client side portfolio radar fetch failed:", err);
      return {
        success: true,
        data: [],
        allData: [],
        sp500Return12m: 0.15,
        updatedAt: new Date().toISOString(),
        totalAnalyzed: tickersToAnalyze.length,
        totalPassed: 0,
        error: String(err),
      };
    }
  }

  const { data, error } = await supabase.functions.invoke('radar-assimetria', {
    body: { tab, customTickers },
  });
  if (error) throw new Error(error.message || 'Failed to invoke radar function');
  if (!data?.success) throw new Error(data?.error || 'Failed to fetch radar data');
  return data;
}

export function useRadarData(tab: string, customTickers?: string[], userPositionsMeta?: UserPositionMeta[]) {
  return useQuery({
    queryKey: ['radar', tab, customTickers ? customTickers.join(',') : '', userPositionsMeta ? JSON.stringify(userPositionsMeta) : ''],
    queryFn: () => fetchRadar(tab, customTickers, userPositionsMeta),
    staleTime: 5 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
