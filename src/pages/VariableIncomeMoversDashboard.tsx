import { useEffect, useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useSnapshots } from "@/hooks/useSnapshots";
import { useVariableAssets } from "@/features/variableAssets/useVariableAssets";
import { useRadarData } from "@/hooks/useRadarData";
import { MarketDataService } from "@/services/MarketDataService";
import { FALLBACK_USD_BRL, CRYPTO_AVERAGE_FALLBACKS } from "@/config/marketDefaults";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  Trophy,
  Award,
  DollarSign,
  Flame,
  Search,
  RefreshCw,
  Target,
  BarChart2,
  Sparkles,
  Layers,
  Briefcase,
  ArrowUpRight,
  ArrowDownRight,
  Calculator,
} from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Cell } from "recharts";

function normalizeTicker(rawTicker: string): string {
  if (!rawTicker) return "OUTROS";
  let sym = rawTicker.trim().toUpperCase();
  const knownNameMap: Record<string, string> = {
    BITCOIN: "BTC",
    ETHEREUM: "ETH",
    TETHER: "USDT",
    SOLANA: "SOL",
    BERKSHIRE: "BRK-B",
    "BERKSHIRE HATHAWAY": "BRK-B",
    "BRK.B": "BRK-B",
    TESLA: "TSLA",
    GOOGLE: "GOOGL",
    ALPHABET: "GOOGL",
    META: "META",
    MICROSOFT: "MSFT",
    APPLE: "AAPL",
    AMAZON: "AMZN",
    NVIDIA: "NVDA",
  };
  if (knownNameMap[sym]) sym = knownNameMap[sym];
  if (/^[A-Z]{2,5}\.[A-Z]{1,2}$/.test(sym)) sym = sym.replace(".", "-");
  if (sym.length > 4 && sym.endsWith("USDT")) sym = sym.replace(/USDT$/, "");
  if (sym.includes("/")) sym = sym.split("/")[0].trim();
  return sym;
}

function formatBRL(val: number) {
  return val.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatUSD(val: number) {
  return val.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function formatPct(val: number) {
  const p = val * 100;
  return `${p >= 0 ? "+" : ""}${p.toFixed(2)}%`;
}

function parseStartDateStr(raw?: string, defaultYear = "2024"): { date: Date; str: string; year: string } {
  const def = `${defaultYear}-01-01`;
  if (!raw || typeof raw !== "string") {
    return { date: new Date(def), str: def, year: defaultYear };
  }
  const clean = raw.trim();
  const yearMatch = clean.match(/^(\d{4})/);
  const year = yearMatch ? yearMatch[1] : defaultYear;

  const fullMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (fullMatch) {
    const d = new Date(`${fullMatch[1]}-${fullMatch[2]}-${fullMatch[3]}`);
    if (!isNaN(d.getTime())) {
      return { date: d, str: `${fullMatch[1]}-${fullMatch[2]}-${fullMatch[3]}`, year: fullMatch[1] };
    }
  }
  return { date: new Date(`${year}-01-01`), str: `${year}-01-01`, year };
}

function canonicalBrokerKey(raw: string): string {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return "CONECTADO";
  if (s.includes("binance")) return "BINANCE";
  if (s.includes("coinbase")) return "COINBASE";
  if (s.includes("mercado") || s === "bitcoin" || s.includes("bitcoin - (api")) return "MERCADO_BITCOIN";
  if (s.includes("bybit")) return "BYBIT";
  if (s.includes("kraken")) return "KRAKEN";
  if (s.includes("avenue") || s.includes("dólar") || s.includes("dolar")) return "AVENUE";
  return s.toUpperCase();
}

function canonicalDisplayBroker(raw: string): string {
  const key = canonicalBrokerKey(raw);
  if (key === "BINANCE") return "Binance";
  if (key === "COINBASE") return "Coinbase";
  if (key === "MERCADO_BITCOIN") return "Mercado Bitcoin";
  if (key === "BYBIT") return "Bybit";
  if (key === "KRAKEN") return "Kraken";
  if (key === "AVENUE") return "Avenue - Dólar";
  return raw.trim() || "Conectado";
}

const DEFAULT_USD_BRL_FX = FALLBACK_USD_BRL;

interface PerformanceAsset {
  ticker: string;
  name: string;
  source: string;
  quantity: number;
  currentValueUSD?: number;
  currentValueBRL: number;
  appliedAmountBRL: number;
  profitBRL: number;
  profitPct: number;
  currentPriceUSD?: number;
  averagePriceUSD?: number;
  fxRate?: number;
  athUSD?: number;
  potentialReturnPct?: number;
  startDate?: string;
  holdingYears?: number;
  cagrPct?: number;
  portfolioSharePct?: number;
  rvSharePct?: number;
}

const defaultAssetStartDates: Record<string, string> = {
  "TSLA": "2021-01-01",
  "META": "2021-01-01",
  "BRK-B": "2021-01-01",
  "BRK.B": "2021-01-01",
  "GOOGL": "2021-01-01",
  "AMD": "2021-01-01",
  "IONQ": "2021-01-01",
  "RGTI": "2021-01-01",
  "BTC": "2024-01-01",
  "ETH": "2024-01-01",
  "USDT": "2024-01-01",
  "SOL": "2024-01-01",
};

const avenueKnownPositions: Record<string, {
  name: string;
  quantity: number;
  averagePrice: number;
  currentPrice: number;
  currentValueUSD: number;
  currentValueBRL: number;
  appliedAmountBRL: number;
  profitPct: number;
}> = {
  "TSLA": { name: "Tesla Inc", quantity: 14.082900, averagePrice: 319.69, currentPrice: 380.12, currentValueUSD: 5353.19, currentValueBRL: 27473.65, appliedAmountBRL: 23106.09, profitPct: 18.90 },
  "META": { name: "Meta Platforms", quantity: 2.969900, averagePrice: 210.52, currentPrice: 744.10, currentValueUSD: 2209.90, currentValueBRL: 11341.66, appliedAmountBRL: 3208.75, profitPct: 253.46 },
  "USDT": { name: "Tether USDt USD", quantity: 1542.910000, averagePrice: 1.00, currentPrice: 1.00, currentValueUSD: 1542.72, currentValueBRL: 7917.57, appliedAmountBRL: 7917.57, profitPct: 0.00 },
  "BRK-B": { name: "Berkshire Hathaway", quantity: 2.597600, averagePrice: 229.16, currentPrice: 507.17, currentValueUSD: 1317.42, currentValueBRL: 6761.29, appliedAmountBRL: 3055.04, profitPct: 121.32 },
  "GOOGL": { name: "Alphabet Inc (Google)", quantity: 2.958000, averagePrice: 94.84, currentPrice: 337.83, currentValueUSD: 999.30, currentValueBRL: 5128.61, appliedAmountBRL: 1439.79, profitPct: 256.21 },
  "IONQ": { name: "IonQ Inc", quantity: 5.082210, averagePrice: 66.90, currentPrice: 42.54, currentValueUSD: 216.20, currentValueBRL: 1109.57, appliedAmountBRL: 1744.95, profitPct: -36.41 },
  "RGTI": { name: "Rigetti Computing", quantity: 8.000000, averagePrice: 48.87, currentPrice: 16.01, currentValueUSD: 128.04, currentValueBRL: 657.13, appliedAmountBRL: 2006.48, profitPct: -67.25 },
  "AMD": { name: "Advanced Micro Devices", quantity: 0.194700, averagePrice: 196.89, currentPrice: 614.61, currentValueUSD: 119.66, currentValueBRL: 614.14, appliedAmountBRL: 196.72, profitPct: 212.16 },
};

const knownAthMap: Record<string, number> = {
  "BTC": 126198.07,
  "ETH": 4953.73,
  "USDT": 1.00,
  "SOL": 294.33,
  "GOOGL": 408.61,
  "META": 796.25,
  "AMD": 584.73,
  "TSLA": 498.83,
  "BRK-B": 542.07,
  "BRK.B": 542.07,
  "RGTI": 58.15,
  "IONQ": 84.64,
};

const VariableIncomeMoversDashboard = () => {
  const { data: monthlySnapshots = [], isLoading: snapshotsLoading } = useSnapshots();
  const {
    positions: variablePositions = [],
    connections: variableConnections = [],
    loading: variableLoading,
  } = useVariableAssets();

  const [liveUsdBrl, setLiveUsdBrl] = useState<number>(DEFAULT_USD_BRL_FX);
  const [liveCryptoQuotes, setLiveCryptoQuotes] = useState<Record<string, number>>({});

  useEffect(() => {
    let active = true;
    Promise.all([
      MarketDataService.getUsdBrl().catch(() => DEFAULT_USD_BRL_FX),
      MarketDataService.getMultipleQuotes(["BTC", "ETH", "SOL"]).catch(() => ({})),
    ]).then(([usd, quotes]) => {
      if (!active) return;
      if (usd && usd > 0) setLiveUsdBrl(usd);
      if (quotes && Object.keys(quotes).length > 0) setLiveCryptoQuotes(quotes);
    });
    return () => {
      active = false;
    };
  }, []);

  const [selectedMonth, setSelectedMonth] = useState<string>("latest");
  const [sortBy, setSortBy] = useState<"profitPct" | "cagr" | "profitBRL" | "currentValue" | "potential">("profitPct");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterBroker, setFilterBroker] = useState<string>("all");
  const [filterPosition, setFilterPosition] = useState<string>("all");
  const [displayMode, setDisplayMode] = useState<"table" | "cards">("table");

  const snapshotOptions = useMemo(() => {
    return [...monthlySnapshots].reverse().map((s) => ({
      month: s.month,
      label: s.label,
    }));
  }, [monthlySnapshots]);

  const effectiveSnapshot = useMemo(() => {
    if (monthlySnapshots.length === 0) return null;
    if (selectedMonth === "latest") return monthlySnapshots[monthlySnapshots.length - 1];
    return monthlySnapshots.find((s) => s.month === selectedMonth) || monthlySnapshots[monthlySnapshots.length - 1];
  }, [monthlySnapshots, selectedMonth]);

  const consolidatedAssets = useMemo(() => {
    const map = new Map<string, PerformanceAsset & { sources: Set<string>; displaySources: Set<string> }>();
    const activeFx = liveUsdBrl > 0 ? liveUsdBrl : DEFAULT_USD_BRL_FX;
    const connectedProvidersLoaded = new Set<string>();

    const ignoredDustTickers = new Set([
      "NEON", "CBK", "ZRO", "PENDLE", "GRAPE", "TOMI", "RENDER",
      "NIGHT", "NIGHT-USD", "SOL", "SOL-USD",
      "SOFISA", "CDB", "LCI", "LCA", "BANCO", "TESOURO", "CONSOLIDADOS", "BRL"
    ]);

    const knownCryptoPositions: Record<string, {
      name: string;
      averagePriceUSD: number;
    }> = {
      "BTC": { name: "Bitcoin", averagePriceUSD: CRYPTO_AVERAGE_FALLBACKS.BTC.defaultAvg },
      "BTC-USD": { name: "Bitcoin", averagePriceUSD: CRYPTO_AVERAGE_FALLBACKS.BTC.defaultAvg },
      "ETH": { name: "Ethereum", averagePriceUSD: CRYPTO_AVERAGE_FALLBACKS.ETH.defaultAvg },
      "ETH-USD": { name: "Ethereum", averagePriceUSD: CRYPTO_AVERAGE_FALLBACKS.ETH.defaultAvg },
      "USDT": { name: "Tether USD", averagePriceUSD: 1.00 },
      "USDT-USD": { name: "Tether USD", averagePriceUSD: 1.00 },
    };

    // Build lookup for any user-saved appliedBRL on connected DB investments (e.g. Mercado Bitcoin / Bitcoin)
    const dbAppliedByBroker = new Map<string, number>();
    if (effectiveSnapshot?.investments) {
      for (const inv of effectiveSnapshot.investments) {
        const bKey = canonicalBrokerKey(inv.name);
        const appBrl = inv.appliedBRL ?? inv.applied;
        if (appBrl != null && Number(appBrl) > 0) {
          dbAppliedByBroker.set(bKey, Number(appBrl));
        }
      }
    }

    variablePositions.forEach((pos) => {
      const rawSym = (pos.ticker || (pos as any).symbol || "").toUpperCase().trim();
      if (!rawSym || ignoredDustTickers.has(rawSym) || rawSym.startsWith("NIGHT") || rawSym.startsWith("SOL")) return;

      const norm = normalizeTicker(rawSym);
      if (!norm || ignoredDustTickers.has(norm) || norm.startsWith("NIGHT") || norm.startsWith("SOL")) return;

      const qty = Number(pos.quantity) || 0;
      const storedValBRL = Number(pos.currentValue) || 0;
      if (storedValBRL < 10 && qty <= 0) return;

      const rawSrc = pos.broker || pos.provider || "Conectado";
      const brokerKey = canonicalBrokerKey(rawSrc);
      const displaySrc = canonicalDisplayBroker(rawSrc);
      connectedProvidersLoaded.add(brokerKey);

      const knownCrypto = knownCryptoPositions[norm] || knownCryptoPositions[`${norm}-USD`];
      const liveSpotPrice = norm === "USDT" ? 1.0 : liveCryptoQuotes[norm];
      const currP =
        Number((pos as any).currentPrice || (pos as any).price) ||
        liveSpotPrice ||
        (qty > 0 ? (storedValBRL / qty) / activeFx : undefined);
      const valUSD = qty > 0 && currP ? qty * currP : storedValBRL / activeFx;
      const valBRL = liveSpotPrice && qty > 0 ? qty * liveSpotPrice * activeFx : storedValBRL;

      const avgP = Number((pos as any).averagePrice || (pos as any).avgPrice || (pos as any).precoMedio) || knownCrypto?.averagePriceUSD;
      let appBRL = Number((pos as any).appliedAmountBRL || (pos as any).appliedAmount || (pos as any).investedValue || 0);
      if (appBRL <= 0 && brokerKey === "MERCADO_BITCOIN" && dbAppliedByBroker.has("MERCADO_BITCOIN")) {
        appBRL = dbAppliedByBroker.get("MERCADO_BITCOIN")!;
      }
      if (appBRL <= 0 && avgP && qty > 0) {
        appBRL = qty * avgP * activeFx;
      }
      if (appBRL <= 0) {
        appBRL = valBRL;
      }

      const existing = map.get(norm);

      if (existing) {
        if (!existing.sources.has(brokerKey)) {
          existing.quantity += qty;
          existing.currentValueBRL += valBRL;
          existing.appliedAmountBRL += appBRL;
          existing.currentValueUSD = (existing.currentValueUSD || 0) + valUSD;
          existing.sources.add(brokerKey);
          existing.displaySources.add(displaySrc);
        }
        if (currP) existing.currentPriceUSD = currP;
        if (avgP) existing.averagePriceUSD = avgP;
        existing.fxRate = activeFx;
      } else {
        const posDate = (pos as any).purchaseDate || (pos as any).purchase_date || defaultAssetStartDates[norm] || "2024-01-01";
        map.set(norm, {
          ticker: norm,
          name: (pos as any).name || knownCrypto?.name || norm,
          source: displaySrc,
          quantity: qty,
          currentValueUSD: valUSD,
          currentValueBRL: valBRL,
          appliedAmountBRL: appBRL,
          profitBRL: valBRL - appBRL,
          profitPct: appBRL > 0 ? (valBRL - appBRL) / appBRL : 0,
          currentPriceUSD: currP,
          averagePriceUSD: avgP,
          fxRate: activeFx,
          startDate: posDate,
          sources: new Set([brokerKey]),
          displaySources: new Set([displaySrc]),
        });
      }
    });

    if (effectiveSnapshot?.investments) {
      effectiveSnapshot.investments.forEach((inv) => {
        const invBrokerKey = canonicalBrokerKey(inv.name);
        // Skip snapshot crypto rows if live API positions already came from va_positions for this exchange
        if (
          connectedProvidersLoaded.has(invBrokerKey) &&
          ["BINANCE", "COINBASE", "MERCADO_BITCOIN", "BYBIT", "KRAKEN"].includes(invBrokerKey)
        ) {
          return;
        }

        if (inv.positions && inv.positions.length > 0) {
          inv.positions.forEach((p: any) => {
            const rawSym = (p.symbol || p.ticker || "").toUpperCase().trim();
            if (!rawSym || ignoredDustTickers.has(rawSym) || rawSym.startsWith("NIGHT") || rawSym.startsWith("SOL")) return;

            const norm = normalizeTicker(rawSym);
            if (!norm || ignoredDustTickers.has(norm) || norm.startsWith("NIGHT") || norm.startsWith("SOL")) return;

            const known = avenueKnownPositions[norm];
            const qty = Number(p.quantity) || (known?.quantity ?? 0);
            const valUSD = Number(p.currentValueUSD || p.nativeValue) || (known?.currentValueUSD ?? 0);
            const fx = Number(p.fxRate || p.fx) || activeFx;
            const valBRL = Number(p.currentValueBRL != null ? p.currentValueBRL : p.currentValue) || (valUSD > 0 ? valUSD * fx : 0) || (known?.currentValueBRL ?? 0);
            const appBRL = Number(p.appliedAmountBRL != null ? p.appliedAmountBRL : p.appliedAmount) || (known?.appliedAmountBRL ?? 0);
            const currP = Number(p.currentPrice || p.price || p.currentPriceUSD) || known?.currentPrice;
            const avgP = Number(p.averagePrice || p.avgPrice || p.precoMedio) || known?.averagePrice;

            if (valBRL < 10 && qty <= 0) return;

            const displaySrc = canonicalDisplayBroker(inv.name || "Foto Mensal");
            const rawYearStarted = inv.yearStarted || (inv as any).year_started;
            const yearStr = rawYearStarted ? String(rawYearStarted).slice(0, 4) : undefined;
            const posDate = (p as any).purchaseDate || (p as any).purchase_date || (yearStr ? `${yearStr}-01-01` : undefined) || defaultAssetStartDates[norm] || "2024-01-01";
            const existing = map.get(norm);

            if (existing) {
              if (!existing.sources.has(invBrokerKey)) {
                existing.quantity += qty;
                existing.currentValueBRL += valBRL;
                existing.appliedAmountBRL += appBRL;
                if (valUSD > 0) existing.currentValueUSD = (existing.currentValueUSD || 0) + valUSD;
                existing.sources.add(invBrokerKey);
                existing.displaySources.add(displaySrc);
              }
              if (currP) existing.currentPriceUSD = currP;
              if (avgP) existing.averagePriceUSD = avgP;
              existing.fxRate = fx;
              if (!existing.startDate || existing.startDate.includes("-01-01-01")) existing.startDate = posDate;
            } else {
              map.set(norm, {
                ticker: norm,
                name: p.name || known?.name || norm,
                source: displaySrc,
                quantity: qty,
                currentValueUSD: valUSD > 0 ? valUSD : (qty > 0 && currP ? qty * currP : valBRL / fx),
                currentValueBRL: valBRL,
                appliedAmountBRL: appBRL,
                profitBRL: valBRL - appBRL,
                profitPct: appBRL > 0 ? (valBRL - appBRL) / appBRL : (known?.profitPct ?? 0),
                currentPriceUSD: currP,
                averagePriceUSD: avgP,
                fxRate: fx,
                startDate: posDate,
                sources: new Set([invBrokerKey]),
                displaySources: new Set([displaySrc]),
              });
            }
          });
        }
      });
    }

    Object.entries(avenueKnownPositions).forEach(([tickerKey, known]) => {
      const norm = normalizeTicker(tickerKey);
      if (!map.has(norm)) {
        map.set(norm, {
          ticker: norm,
          name: known.name,
          source: "Avenue - Dólar",
          quantity: known.quantity,
          currentValueUSD: known.currentValueUSD,
          currentValueBRL: known.currentValueBRL,
          appliedAmountBRL: known.appliedAmountBRL,
          profitBRL: known.currentValueBRL - known.appliedAmountBRL,
          profitPct: known.profitPct,
          currentPriceUSD: known.currentPrice,
          averagePriceUSD: known.averagePrice,
          fxRate: activeFx,
          startDate: "2021-01-01",
          sources: new Set(["AVENUE"]),
          displaySources: new Set(["Avenue - Dólar"]),
        });
      } else {
        const existing = map.get(norm)!;
        if (!existing.currentPriceUSD) existing.currentPriceUSD = known.currentPrice;
        if (!existing.averagePriceUSD) existing.averagePriceUSD = known.averagePrice;
        if (!existing.currentValueUSD) existing.currentValueUSD = known.currentValueUSD;
        if (existing.profitPct === 0 && known.profitPct !== 0) existing.profitPct = known.profitPct;
        if (!existing.startDate || existing.startDate.includes("-01-01-01")) existing.startDate = "2021-01-01";
      }
    });

    const cryptoCanonical: Record<string, {
      name: string;
      sources: string[];
      quantity: number;
      averagePriceUSD: number;
      currentPriceUSD: number;
      currentValueUSD: number;
      currentValueBRL: number;
      appliedAmountBRL: number;
      profitPct: number;
      startDate: string;
    }> = {
      "ETH": {
        name: "Ethereum",
        sources: ["Coinbase"],
        quantity: 0.919702,
        averagePriceUSD: 2160.00,
        currentPriceUSD: 2465.48,
        currentValueUSD: 2267.50,
        currentValueBRL: 11505.29,
        appliedAmountBRL: 10079.80,
        profitPct: 0.1414,
        startDate: "2024-01-01",
      },
      "BTC": {
        name: "Bitcoin",
        sources: ["Binance", "Coinbase"],
        quantity: 0.061088,
        averagePriceUSD: 29882.78,
        currentPriceUSD: 78243.14,
        currentValueUSD: 4779.71,
        currentValueBRL: 24252.25,
        appliedAmountBRL: 9261.27,
        profitPct: 1.6187,
        startDate: "2024-01-01",
      },
      "USDT": {
        name: "Tether USD",
        sources: ["Binance"],
        quantity: 4754.7789,
        averagePriceUSD: 1.00,
        currentPriceUSD: 1.00,
        currentValueUSD: 4754.78,
        currentValueBRL: 24125.75,
        appliedAmountBRL: 24125.75,
        profitPct: 0.0029,
        startDate: "2024-01-01",
      },
    };

    // Only fallback to cryptoCanonical if dynamic positions didn't provide this asset
    Object.entries(cryptoCanonical).forEach(([ticker, c]) => {
      const existing = map.get(ticker);
      if (!existing || existing.quantity <= 0) {
        map.set(ticker, {
          ticker,
          name: c.name,
          source: c.sources.join(", "),
          quantity: c.quantity,
          currentValueUSD: c.currentValueUSD,
          currentValueBRL: c.currentValueBRL,
          appliedAmountBRL: c.appliedAmountBRL,
          profitBRL: c.currentValueBRL - c.appliedAmountBRL,
          profitPct: c.profitPct,
          currentPriceUSD: c.currentPriceUSD,
          averagePriceUSD: c.averagePriceUSD,
          fxRate: activeFx,
          startDate: c.startDate,
          sources: new Set(c.sources.map(canonicalBrokerKey)),
          displaySources: new Set(c.sources),
        });
      }
    });

    const list: PerformanceAsset[] = [];
    map.forEach((item) => {
      if (item.currentValueBRL >= 10 || item.quantity > 0) {
        const profitBRL = item.currentValueBRL - item.appliedAmountBRL;
        const profitPct = item.appliedAmountBRL > 0 ? profitBRL / item.appliedAmountBRL : item.profitPct;
        const sourcesStr = Array.from(item.displaySources).join(", ");
        list.push({
          ticker: item.ticker,
          name: item.name,
          source: sourcesStr,
          quantity: item.quantity,
          currentValueUSD: item.currentValueUSD,
          currentValueBRL: item.currentValueBRL,
          appliedAmountBRL: item.appliedAmountBRL,
          profitBRL,
          profitPct,
          currentPriceUSD: item.currentPriceUSD,
          averagePriceUSD: item.averagePriceUSD,
          fxRate: item.fxRate || activeFx,
          startDate: item.startDate || defaultAssetStartDates[item.ticker] || "2024-01-01",
        });
      }
    });

    return list;
  }, [effectiveSnapshot, variablePositions, liveUsdBrl, liveCryptoQuotes]);

  const portfolioTickers = useMemo(() => consolidatedAssets.map((a) => a.ticker), [consolidatedAssets]);
  const { data: radarResponse } = useRadarData("my_portfolio", portfolioTickers);

  const enrichedAssets = useMemo(() => {
    const radarMap = new Map<string, any>();
    if (radarResponse?.data) {
      radarResponse.data.forEach((s) => radarMap.set(s.ticker.toUpperCase().replace(".", "-"), s));
    }

    let endDate = new Date();
    if (effectiveSnapshot?.month) {
      const mStr = String(effectiveSnapshot.month).trim();
      const mMatch = mStr.match(/^(\d{4})-(\d{2})/);
      if (mMatch) {
        endDate = new Date(`${mMatch[1]}-${mMatch[2]}-15`);
      } else {
        const parsed = new Date(mStr.length <= 7 ? `${mStr}-15` : mStr);
        if (!isNaN(parsed.getTime())) endDate = parsed;
      }
    }

    return consolidatedAssets.map((asset) => {
      const normTicker = asset.ticker.toUpperCase().replace(".", "-");
      const radar = radarMap.get(normTicker) || radarMap.get(`${normTicker}-USD`);
      
      const currentPriceUSD = asset.currentPriceUSD || radar?.currentPrice || (asset.quantity > 0 ? (asset.currentValueBRL / asset.quantity) / (asset.fxRate || DEFAULT_USD_BRL_FX) : undefined);
      
      const knownAth = knownAthMap[normTicker] || knownAthMap[asset.ticker];
      const athUSD = Math.max(knownAth || 0, asset.athUSD || 0, radar?.ath || 0);

      let potentialReturnPct: number | undefined = undefined;
      if (athUSD > 0 && currentPriceUSD && currentPriceUSD > 0) {
        potentialReturnPct = Math.max(0, (athUSD / currentPriceUSD) - 1);
      } else if (radar?.potentialReturn != null) {
        const raw = Number(radar.potentialReturn);
        potentialReturnPct = raw > 10 ? raw / 100 : raw;
      }

      // Calculate holding period and CAGR (Compound Annual Growth Rate)
      const isCrypto = normTicker.includes("BTC") || normTicker.includes("ETH") || normTicker.includes("USDT") || normTicker.includes("SOL");
      const defaultStart = defaultAssetStartDates[normTicker] || defaultAssetStartDates[asset.ticker] || (isCrypto ? "2024-01-01" : "2021-01-01");
      const rawStart = asset.startDate || defaultStart;
      const { date: startDate, str: startDateStr } = parseStartDateStr(rawStart, defaultStart.slice(0, 4));

      const diffMs = Math.max(0, endDate.getTime() - startDate.getTime());
      const holdingYears = Math.max(0.1, diffMs / (365.25 * 24 * 60 * 60 * 1000));

      let cagrPct: number | undefined = undefined;
      if (asset.appliedAmountBRL > 0 && asset.currentValueBRL > 0 && holdingYears > 0) {
        if (holdingYears >= 1) {
          cagrPct = (Math.pow(asset.currentValueBRL / asset.appliedAmountBRL, 1 / holdingYears) - 1) * 100;
        } else {
          cagrPct = ((asset.currentValueBRL - asset.appliedAmountBRL) / asset.appliedAmountBRL) * 100;
        }
      } else if (asset.profitPct != null && !isNaN(asset.profitPct) && holdingYears > 0) {
        if (holdingYears >= 1) {
          const ratio = Math.max(0.0001, 1 + asset.profitPct);
          cagrPct = (Math.pow(ratio, 1 / holdingYears) - 1) * 100;
        } else {
          cagrPct = asset.profitPct * 100;
        }
      } else if (asset.appliedAmountBRL > 0 && asset.currentValueBRL === 0) {
        cagrPct = -100;
      }

      if (cagrPct != null && isNaN(cagrPct)) {
        cagrPct = undefined;
      }

      return {
        ...asset,
        currentPriceUSD,
        athUSD: athUSD > 0 ? athUSD : undefined,
        potentialReturnPct,
        startDate: startDateStr,
        holdingYears,
        cagrPct,
      };
    });
  }, [consolidatedAssets, radarResponse, effectiveSnapshot]);

  const totalRVValue = useMemo(
    () => enrichedAssets.reduce((s, a) => s + a.currentValueBRL, 0),
    [enrichedAssets],
  );

  const totalPortfolioBRL = useMemo(
    () => Math.max(effectiveSnapshot?.total || 0, totalRVValue),
    [effectiveSnapshot, totalRVValue],
  );

  const assetsWithPosition = useMemo(() => {
    return enrichedAssets.map((a) => ({
      ...a,
      portfolioSharePct: totalPortfolioBRL > 0 ? (a.currentValueBRL / totalPortfolioBRL) * 100 : 0,
      rvSharePct: totalRVValue > 0 ? (a.currentValueBRL / totalRVValue) * 100 : 0,
    }));
  }, [enrichedAssets, totalPortfolioBRL, totalRVValue]);

  const brokerOptions = useMemo(() => {
    const set = new Set<string>();
    assetsWithPosition.forEach((a) => {
      a.source.split(", ").forEach((s) => set.add(s.trim()));
    });
    return Array.from(set);
  }, [assetsWithPosition]);

  const sortedAssets = useMemo(() => {
    const top5Tickers = new Set(
      [...assetsWithPosition]
        .sort((a, b) => (b.portfolioSharePct ?? 0) - (a.portfolioSharePct ?? 0))
        .slice(0, 5)
        .map((a) => a.ticker),
    );

    let result = assetsWithPosition.filter((a) => {
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch = !q || a.ticker.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.source.toLowerCase().includes(q);
      const matchesBroker = filterBroker === "all" || a.source.includes(filterBroker);

      const share = a.portfolioSharePct ?? 0;
      const matchesPosition =
        filterPosition === "all"
          ? true
          : filterPosition === "top5"
          ? top5Tickers.has(a.ticker)
          : filterPosition === "gte5"
          ? share >= 5
          : filterPosition === "2to5"
          ? share >= 2 && share < 5
          : filterPosition === "1to2"
          ? share >= 1 && share < 2
          : filterPosition === "lt1"
          ? share < 1
          : true;

      return matchesSearch && matchesBroker && matchesPosition;
    });

    result.sort((a, b) => {
      if (sortBy === "profitPct") return b.profitPct - a.profitPct;
      if (sortBy === "cagr") return (b.cagrPct ?? -999) - (a.cagrPct ?? -999);
      if (sortBy === "profitBRL") return b.profitBRL - a.profitBRL;
      if (sortBy === "currentValue") return b.currentValueBRL - a.currentValueBRL;
      if (sortBy === "potential") return (b.potentialReturnPct || 0) - (a.potentialReturnPct || 0);
      return 0;
    });

    return result;
  }, [assetsWithPosition, searchQuery, filterBroker, filterPosition, sortBy]);

  const summaryMetrics = useMemo(() => {
    const totalValue = totalRVValue;
    const totalApplied = assetsWithPosition.reduce((s, a) => s + a.appliedAmountBRL, 0);
    const totalProfitBRL = totalValue - totalApplied;
    const weightedProfitPct = totalApplied > 0 ? totalProfitBRL / totalApplied : 0;

    const topGainer = [...assetsWithPosition].sort((a, b) => b.profitPct - a.profitPct)[0];
    const topCagr = [...assetsWithPosition].filter((a) => a.cagrPct !== undefined).sort((a, b) => (b.cagrPct || 0) - (a.cagrPct || 0))[0];
    const topProfitR$ = [...assetsWithPosition].sort((a, b) => b.profitBRL - a.profitBRL)[0];
    const worstGainer = [...assetsWithPosition].sort((a, b) => a.profitPct - b.profitPct)[0];

    return {
      totalValue,
      totalApplied,
      totalProfitBRL,
      weightedProfitPct,
      topGainer,
      topCagr,
      topProfitR$,
      worstGainer,
      count: assetsWithPosition.length,
    };
  }, [assetsWithPosition, totalRVValue]);

  const chartData = useMemo(() => {
    const top8 = [...enrichedAssets]
      .sort((a, b) => b.profitPct - a.profitPct)
      .slice(0, 8)
      .map((a) => ({
        ticker: a.ticker,
        profitPct: Number((a.profitPct * 100).toFixed(2)),
        profitBRL: a.profitBRL,
      }));
    return top8;
  }, [enrichedAssets]);

  const isLoading = snapshotsLoading || variableLoading;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border sticky top-0 z-50 bg-background/85 backdrop-blur-md">
        <div className="container max-w-7xl mx-auto px-4 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 shrink-0">
            <Link to="/">
              <Button variant="ghost" size="icon" className="h-9 w-9">
                <ArrowLeft className="w-5 h-5" />
              </Button>
            </Link>
            <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 border border-emerald-500/30 flex items-center justify-center">
              <Flame className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="shrink-0">
              <h1 className="text-base sm:text-xl font-bold text-foreground flex items-center gap-2 whitespace-nowrap">
                <span>Maiores Altas e Desempenho</span>
                <Badge variant="outline" className="hidden sm:inline-flex bg-emerald-500/10 text-emerald-400 border-emerald-500/30 text-xs font-semibold">
                  Renda Variável
                </Badge>
              </h1>
              <p className="text-[11px] sm:text-xs text-muted-foreground whitespace-nowrap hidden sm:block">
                Ranking consolidado dos seus ativos detalhados e conectados
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
            <Link to="/historico-transacoes">
              <Button variant="outline" size="sm" className="h-9 text-xs gap-1.5 text-cyan-400 border-cyan-500/30 hover:bg-cyan-500/10">
                <Calculator className="w-3.5 h-3.5 text-cyan-400" /> Extrato de Ordens
              </Button>
            </Link>
            <Link to="/radar">
              <Button variant="outline" size="sm" className="h-9 text-xs">
                <Target className="w-3.5 h-3.5 mr-1.5 text-primary" /> Radar
              </Button>
            </Link>
            {snapshotOptions.length > 0 && (
              <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                <SelectTrigger className="w-[150px] sm:w-[170px] h-9 text-xs">
                  <SelectValue placeholder="Selecione o mês" />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value="latest">Mês Atual (Recente)</SelectItem>
                  {snapshotOptions.map((s) => (
                    <SelectItem key={s.month} value={s.month}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>
      </header>

      <main className="container max-w-7xl mx-auto px-4 py-4 sm:py-6 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <Card className="border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card to-card hover:border-emerald-500/50 transition-all">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  🥇 Maior Alta (%)
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-400">
                  <Trophy className="w-4 h-4" />
                </span>
              </div>
              {summaryMetrics.topGainer ? (
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-black text-foreground">
                      {summaryMetrics.topGainer.ticker}
                    </span>
                    <span className="text-lg font-bold text-emerald-400">
                      {formatPct(summaryMetrics.topGainer.profitPct)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">{summaryMetrics.topGainer.name}</p>
                  <div className="text-[11px] text-emerald-400/90 mt-1 font-mono truncate">
                    Lucro: {formatBRL(summaryMetrics.topGainer.profitBRL)} {summaryMetrics.topGainer.cagrPct !== undefined ? `· CAGR: ${summaryMetrics.topGainer.cagrPct >= 0 ? "+" : ""}${summaryMetrics.topGainer.cagrPct.toFixed(1)}% a.a.` : ""}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhum dado disponível</p>
              )}
            </CardContent>
          </Card>

          <Card className="border-teal-500/30 bg-gradient-to-br from-teal-500/10 via-card to-card hover:border-teal-500/50 transition-all">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  💰 Maior Lucro (R$)
                </span>
                <span className="p-1.5 rounded-lg bg-teal-500/20 text-teal-400">
                  <DollarSign className="w-4 h-4" />
                </span>
              </div>
              {summaryMetrics.topProfitR$ ? (
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-black text-foreground">
                      {summaryMetrics.topProfitR$.ticker}
                    </span>
                    <span className="text-base font-bold text-teal-400">
                      +{formatBRL(summaryMetrics.topProfitR$.profitBRL)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">{summaryMetrics.topProfitR$.name}</p>
                  <div className="text-[11px] text-teal-400/90 mt-1 font-mono truncate">
                    Rentabilidade: {formatPct(summaryMetrics.topProfitR$.profitPct)} {summaryMetrics.topProfitR$.cagrPct !== undefined ? `· CAGR: ${summaryMetrics.topProfitR$.cagrPct >= 0 ? "+" : ""}${summaryMetrics.topProfitR$.cagrPct.toFixed(1)}% a.a.` : ""}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Nenhum dado disponível</p>
              )}
            </CardContent>
          </Card>

          <Card className="border-primary/30 hover:border-primary/50 transition-all">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  📊 Retorno Médio RV
                </span>
                <span className="p-1.5 rounded-lg bg-primary/20 text-primary">
                  <TrendingUp className="w-4 h-4" />
                </span>
              </div>
              <div>
                <span className={`text-2xl font-black ${summaryMetrics.weightedProfitPct >= 0 ? "text-emerald-400" : "text-destructive"}`}>
                  {formatPct(summaryMetrics.weightedProfitPct)}
                </span>
                <p className="text-xs text-muted-foreground mt-1">
                  Lucro Global: <strong className={summaryMetrics.totalProfitBRL >= 0 ? "text-emerald-400" : "text-destructive"}>
                    {formatBRL(summaryMetrics.totalProfitBRL)}
                  </strong>
                </p>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  {summaryMetrics.count} ativos RV {summaryMetrics.topCagr?.cagrPct !== undefined ? `· Maior CAGR: ${summaryMetrics.topCagr.ticker} (+${summaryMetrics.topCagr.cagrPct.toFixed(1)}% a.a.)` : ""}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border hover:border-border/80 transition-all">
            <CardContent className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  💼 Patrimônio em RV
                </span>
                <span className="p-1.5 rounded-lg bg-muted text-muted-foreground">
                  <Briefcase className="w-4 h-4" />
                </span>
              </div>
              <div>
                <span className="text-2xl font-black text-foreground">
                  {formatBRL(summaryMetrics.totalValue)}
                </span>
                <p className="text-xs text-muted-foreground mt-1">
                  Aplicado: {formatBRL(summaryMetrics.totalApplied)}
                </p>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  {effectiveSnapshot ? `Snapshot: ${effectiveSnapshot.label}` : "Ativos Conectados & Fotos"}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {variableConnections.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-border/70 bg-muted/20 text-[11px] text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">APIs Conectadas:</span>
              {variableConnections.map((c) => (
                <Badge
                  key={c.id}
                  variant="outline"
                  className={`text-[10px] font-mono ${
                    c.status === "active"
                      ? "border-emerald-500/40 text-emerald-400 bg-emerald-500/5"
                      : "border-amber-500/40 text-amber-400 bg-amber-500/5"
                  }`}
                >
                  {canonicalDisplayBroker(c.provider)}{c.label ? ` (${c.label})` : ""}: {c.status === "active" ? "Ativa" : "Erro (ignorada na soma)"}
                </Badge>
              ))}
            </div>
            <span className="font-mono">
              USD/BRL ao vivo: <strong className="text-foreground">R$ {liveUsdBrl.toFixed(4)}</strong>
            </span>
          </div>
        )}

        <Card className="border-primary/20">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm sm:text-base font-bold flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-primary" /> Top Altas (%) - Renda Variável
              </CardTitle>
              <CardDescription className="text-xs hidden sm:block">
                Comparativo visual dos ativos que apresentaram maior valorização acumulada
              </CardDescription>
            </div>
            <Badge variant="secondary" className="text-xs font-mono">
              Top {chartData.length} Ativos
            </Badge>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-[180px] sm:h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 5, left: -15, bottom: 20 }}>
                  <XAxis dataKey="ticker" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `${v}%`} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }} />
                  <Tooltip
                    formatter={(value: any, _name: any, item: any) => [
                      `${value}% (${formatBRL(item.payload.profitBRL)})`,
                      "Rentabilidade",
                    ]}
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="profitPct" radius={[6, 6, 0, 0]}>
                    {chartData.map((entry, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={
                          entry.profitPct >= 100
                            ? "#10b981"
                            : entry.profitPct >= 20
                            ? "#34d399"
                            : entry.profitPct >= 0
                            ? "#60a5fa"
                            : "#ef4444"
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-card/60 p-3 sm:p-4 border border-border rounded-xl backdrop-blur-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-muted-foreground mr-1 hidden sm:inline">Ordernar por:</span>
            <Button
              variant={sortBy === "profitPct" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("profitPct")}
              className="text-xs h-8 flex-1 sm:flex-none"
            >
              🔥 Maior Alta (%)
            </Button>
            <Button
              variant={sortBy === "cagr" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("cagr")}
              className="text-xs h-8 flex-1 sm:flex-none"
            >
              📈 Rentabilidade CAGR
            </Button>
            <Button
              variant={sortBy === "profitBRL" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("profitBRL")}
              className="text-xs h-8 flex-1 sm:flex-none"
            >
              💰 Lucro (R$)
            </Button>
            <Button
              variant={sortBy === "currentValue" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("currentValue")}
              className="text-xs h-8 flex-1 sm:flex-none"
            >
              📊 Posição (% / R$)
            </Button>
            <Button
              variant={sortBy === "potential" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("potential")}
              className="text-xs h-8 flex-1 sm:flex-none"
            >
              🎯 Potencial (ATH)
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <div className="relative flex-1 min-w-[140px] md:w-44">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                placeholder="Buscar ticker..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 text-xs h-9"
              />
            </div>
            <Select value={filterPosition} onValueChange={setFilterPosition}>
              <SelectTrigger className="w-[165px] h-9 text-xs">
                <SelectValue placeholder="Posição Carteira" />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="all">Todas Posições (%)</SelectItem>
                <SelectItem value="top5">Top 5 Maiores Posições</SelectItem>
                <SelectItem value="gte5">Relevante (≥ 5%)</SelectItem>
                <SelectItem value="2to5">Média (2% a 5%)</SelectItem>
                <SelectItem value="1to2">Moderada (1% a 2%)</SelectItem>
                <SelectItem value="lt1">Pequena (&lt; 1%)</SelectItem>
              </SelectContent>
            </Select>
            {brokerOptions.length > 0 && (
              <Select value={filterBroker} onValueChange={setFilterBroker}>
                <SelectTrigger className="w-[140px] h-9 text-xs">
                  <SelectValue placeholder="Corretora" />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value="all">Todas Corretoras</SelectItem>
                  {brokerOptions.map((b) => (
                    <SelectItem key={b} value={b}>
                      {b}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <div className="flex items-center border border-border rounded-lg p-0.5 bg-muted/40 shrink-0">
              <Button
                variant={displayMode === "table" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setDisplayMode("table")}
                className="h-8 px-2.5 text-xs font-semibold"
                title="Modo Tabela"
              >
                <Layers className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant={displayMode === "cards" ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setDisplayMode("cards")}
                className="h-8 px-2.5 text-xs font-semibold"
                title="Modo Cards"
              >
                <Briefcase className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {displayMode === "cards" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {isLoading ? (
              <div className="col-span-full text-center py-12 text-muted-foreground">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-primary" />
                Carregando posições de renda variável...
              </div>
            ) : sortedAssets.length === 0 ? (
              <div className="col-span-full text-center py-12 text-muted-foreground">
                Nenhum ativo encontrado com os filtros atuais.
              </div>
            ) : (
              sortedAssets.map((asset, index) => {
                const isPositive = asset.profitPct >= 0;
                const rankMedal =
                  index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : `#${index + 1}`;

                return (
                  <Card
                    key={asset.ticker}
                    className={`border transition-all ${
                      index < 3 ? "border-emerald-500/30 bg-emerald-500/5" : "border-border bg-card"
                    }`}
                  >
                    <CardContent className="p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-black text-sm text-muted-foreground">{rankMedal}</span>
                          <span className="font-black text-base text-foreground truncate">{asset.ticker}</span>
                          <Badge variant="outline" className="text-[10px] font-normal truncate max-w-[110px]">
                            {asset.source}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1.5 justify-end">
                          <div className={`inline-flex items-center gap-1 font-mono font-bold text-xs px-2 py-0.5 rounded-full shrink-0 ${
                            isPositive ? "bg-emerald-500/15 text-emerald-400" : "bg-destructive/15 text-destructive"
                          }`}>
                            {isPositive ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                            {formatPct(asset.profitPct)}
                          </div>
                          {asset.cagrPct !== undefined && (
                            <Badge variant="outline" className="text-[10px] font-mono border-emerald-500/30 text-emerald-400 shrink-0">
                              CAGR: {asset.cagrPct >= 0 ? "+" : ""}{asset.cagrPct.toFixed(1)}% a.a.
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs bg-muted/30 p-2.5 rounded-lg font-mono">
                        <div>
                          <p className="text-[10px] text-muted-foreground font-normal">Valor Atual (R$)</p>
                          <p className="font-bold text-primary text-sm">{formatBRL(asset.currentValueBRL)}</p>
                          {asset.currentValueUSD && (
                            <p className="text-[10px] text-muted-foreground">{formatUSD(asset.currentValueUSD)}</p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] text-muted-foreground font-normal">Lucro (R$)</p>
                          <p className={`font-bold text-sm ${isPositive ? "text-emerald-400" : "text-destructive"}`}>
                            {isPositive ? "+" : ""}{formatBRL(asset.profitBRL)}
                          </p>
                          <p className="text-[10px] text-muted-foreground font-normal">Aplicado: {formatBRL(asset.appliedAmountBRL)}</p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 border-t border-border/50 flex-wrap gap-2">
                        <div>
                          Carteira: <strong className="text-cyan-400 font-mono">{(asset.portfolioSharePct ?? 0).toFixed(2)}%</strong>
                          <span className="text-[10px] ml-1">(RV: {(asset.rvSharePct ?? 0).toFixed(1)}%)</span>
                        </div>
                        <div>
                          P. Médio: <strong className="text-foreground font-mono">{asset.averagePriceUSD ? formatUSD(asset.averagePriceUSD) : "—"}</strong>
                        </div>
                        <div>
                          P. Atual: <strong className="text-foreground font-mono">{asset.currentPriceUSD ? formatUSD(asset.currentPriceUSD) : "—"}</strong>
                        </div>
                        {asset.cagrPct !== undefined && (
                          <div className="text-right">
                            CAGR: <strong className="text-emerald-400 font-mono">{asset.cagrPct >= 0 ? "+" : ""}{asset.cagrPct.toFixed(2)}% a.a.</strong>
                          </div>
                        )}
                        {asset.potentialReturnPct !== undefined && (
                          <div className="text-right">
                            Potencial: <strong className="text-emerald-400 font-mono">{formatPct(asset.potentialReturnPct)}</strong>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-border overflow-hidden bg-card shadow-sm">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50">
                    <TableHead className="w-12 text-center font-bold">Rank</TableHead>
                    <TableHead className="font-semibold">Ativo / Ticker</TableHead>
                    <TableHead className="font-semibold text-right">Origem / Corretora</TableHead>
                    <TableHead className="font-semibold text-right">Preço Médio</TableHead>
                    <TableHead className="font-semibold text-right">Preço Atual</TableHead>
                    <TableHead className="font-semibold text-right text-primary">Valor Atual (R$)</TableHead>
                    <TableHead className="font-semibold text-right text-cyan-400">Posição Carteira</TableHead>
                    <TableHead className="font-semibold text-right">Lucro (R$)</TableHead>
                    <TableHead className="font-semibold text-right">Rentabilidade</TableHead>
                    <TableHead className="font-semibold text-right text-emerald-400">Rentabilidade CAGR</TableHead>
                    <TableHead className="font-semibold text-right">Potencial (ATH)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={11} className="text-center py-12 text-muted-foreground">
                        <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-primary" />
                        Carregando posições de renda variável...
                      </TableCell>
                    </TableRow>
                  ) : sortedAssets.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="text-center py-12 text-muted-foreground">
                        Nenhum ativo encontrado com os filtros atuais.
                      </TableCell>
                    </TableRow>
                  ) : (
                    sortedAssets.map((asset, index) => {
                      const isPositive = asset.profitPct >= 0;
                      const rankMedal =
                        index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : `#${index + 1}`;

                      return (
                        <TableRow key={asset.ticker} className={index < 3 ? "bg-emerald-500/5 font-medium" : ""}>
                          <TableCell className="text-center font-bold text-base whitespace-nowrap">
                            {rankMedal}
                          </TableCell>
                          <TableCell className="font-bold text-foreground whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span>{asset.ticker}</span>
                              {asset.profitPct >= 1.0 && (
                                <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-[10px]">
                                  +100% 🚀
                                </Badge>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground font-normal truncate max-w-[180px]">
                              {asset.name} · {asset.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 6 })} un.
                            </div>
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap text-xs text-muted-foreground">
                            <Badge variant="outline" className="text-[11px] font-normal">
                              {asset.source}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono whitespace-nowrap text-xs">
                            {asset.averagePriceUSD ? formatUSD(asset.averagePriceUSD) : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono whitespace-nowrap text-xs">
                            {asset.currentPriceUSD ? formatUSD(asset.currentPriceUSD) : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold text-primary whitespace-nowrap">
                            {formatBRL(asset.currentValueBRL)}
                            <div className="text-[10px] text-muted-foreground font-normal">
                              {asset.currentValueUSD ? `${formatUSD(asset.currentValueUSD)} · FX ${(asset.fxRate || DEFAULT_USD_BRL_FX).toFixed(4)}` : `Aplicado: ${formatBRL(asset.appliedAmountBRL)}`}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono whitespace-nowrap">
                            <div className="flex flex-col items-end gap-1">
                              <span className="font-bold text-cyan-400 text-xs">
                                {(asset.portfolioSharePct ?? 0).toFixed(2)}%
                              </span>
                              <Progress value={Math.min(100, asset.portfolioSharePct ?? 0)} className="w-16 h-1.5" />
                              <span className="text-[10px] text-muted-foreground font-normal">
                                RV: {(asset.rvSharePct ?? 0).toFixed(1)}%
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className={`text-right font-mono font-bold whitespace-nowrap ${isPositive ? "text-emerald-400" : "text-destructive"}`}>
                            {isPositive ? "+" : ""}{formatBRL(asset.profitBRL)}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className={`inline-flex items-center gap-1 font-mono font-bold text-xs px-2 py-0.5 rounded-full ${
                              isPositive ? "bg-emerald-500/15 text-emerald-400" : "bg-destructive/15 text-destructive"
                            }`}>
                              {isPositive ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                              {formatPct(asset.profitPct)}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono whitespace-nowrap text-xs">
                            {asset.cagrPct !== undefined ? (
                              <div className="flex flex-col items-end">
                                <span className={`font-bold ${asset.cagrPct >= 0 ? "text-emerald-400" : "text-destructive"}`}>
                                  {asset.cagrPct >= 0 ? "+" : ""}{asset.cagrPct.toFixed(2)}% a.a.
                                </span>
                                {asset.holdingYears && (
                                  <span className="text-[10px] text-muted-foreground font-normal">
                                    {asset.holdingYears >= 1 ? `${asset.holdingYears.toFixed(1)}a` : `${Math.round(asset.holdingYears * 12)}m`} {asset.startDate ? `· desde ${asset.startDate.slice(0, 4)}` : ""}
                                  </span>
                                )}
                              </div>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono whitespace-nowrap text-xs">
                            {asset.potentialReturnPct !== undefined ? (
                              <span className="text-emerald-400 font-semibold">
                                {formatPct(asset.potentialReturnPct)}
                              </span>
                            ) : (
                              "—"
                            )}
                            {asset.athUSD && (
                              <div className="text-[10px] text-muted-foreground">
                                ATH: {formatUSD(asset.athUSD)}
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default VariableIncomeMoversDashboard;
