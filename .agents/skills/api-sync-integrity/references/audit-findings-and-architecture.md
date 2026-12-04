# API Sync & Consistency Audit Reference (2026-12-03)

Reference record of all external API integrations, Supabase Edge Functions, resolved bugs, and architectural boundaries audited across commits `3125efa` and `583301c`.

---

## 1. Live APIs & Edge Functions Map

| Surface / Endpoint | Consumers | Purpose & Notes |
| :--- | :--- | :--- |
| `https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,GBP-BRL` | `src/lib/fx.ts`, `MarketDataService.ts` | Primary commercial FX source (5-min `localStorage` cache `fx_rates_brl_v2`). |
| `https://api.frankfurter.dev/v1/latest?base=...&symbols=BRL` | `src/lib/fx.ts` | Secondary FX fallback when AwesomeAPI fails. |
| `https://api.binance.com/api/v3/ticker/price?symbol=${SYM}USDT` | `MarketDataService.ts`, `asset-quote` | Direct CORS-enabled spot crypto USD price. |
| `https://api.binance.com/api/v3/klines?symbol=${SYM}USDT&interval=1d&limit=500` | `src/hooks/useRadarData.ts` | Direct CORS-enabled daily OHLCV candles for crypto (avoids CORS proxy failure). |
| `https://api.coinbase.com/v2/prices/${SYM}-USD/spot` | `MarketDataService.ts` | Secondary direct spot crypto USD fallback. |
| Supabase `asset-quote` (`supabase/functions/asset-quote/index.ts`) | `MarketDataService.ts`, `useRadarData.ts` | Supports `action: "quote"` (`brapi`, `coingecko`, `binance`/`coinbase`/`bybit`, `yahoo`, `auto`) + `type: "crypto" \| "stock"`, and `action: "search"`. |
| Supabase `variable-assets` (`supabase/functions/variable-assets/index.ts`) | `useVariableAssets.ts`, `useMarketSync.ts`, `ExchangeOrdersSyncService.ts`, `Index.tsx` | Exchange custody & orders sync (`list`, `sync_all`, `sync_trades`, Mercado Bitcoin v4, Binance Spot/Convert/Fiat/Earn, Coinbase, Bybit). |
| Supabase `radar-assimetria` (`supabase/functions/radar-assimetria/index.ts`) | `useRadarData.ts` (tabs other than `my_portfolio`) | Server-side Yahoo `2y/1d` analysis for `big_techs` / `growth`. Applies hard momentum/ATH distance filters (`potentialReturn >= 0.30`, `0.10 <= distanceFromAth <= 0.45`). |
| Supabase `radar-tesouro` (`supabase/functions/radar-tesouro/index.ts`) | `useTesouroData.ts` -> `RadarTesouro.tsx` | Fetches Tesouro Transparente CSV (`precotaxatesourodireto.csv`) for latest `Data Base`. |
| `api.allorigins.win/raw` & `corsproxy.io` -> Yahoo `v8/finance/chart` | `useRadarData.ts`, `MarketDataService.ts` (`getQuoteDetails`, `getPeakQuotes`, `searchSymbols`) | Browser fallback for full `range=max` ATH/MA200 stock charts when direct exchange/Edge Function endpoints do not provide history. |

---

## 2. Bugs Found & Fixed (Audit Reference)

### A. `asset-quote` Crypto-vs-ETF Symbol Collision
- **File**: `supabase/functions/asset-quote/index.ts`
- **Root Cause**: `Deno.serve` ignored `body.type`, and `provider === "auto"` ran `fetchBrapi(symbol) || fetchYahoo(symbol) || fetchCoingecko(symbol)`. Querying `"BTC"` hit Yahoo ETF `BTC` (*Grayscale Bitcoin Mini Trust ETF*, ~$23.18) before CoinGecko/Bitcoin.
- **Fix**: Added `KNOWN_CRYPTOS`, `fetchBinanceCrypto()`, `assetType = String(body.type || '').toLowerCase()`, forced `${upperClean}-USD` when calling `fetchYahoo` for crypto, and routed `isCrypto` to Binance -> Yahoo `-USD` -> CoinGecko USD.
- **Client safeguard**: `MarketDataService.ts` always tries direct Binance/Coinbase spot first for `CRYPTO_SYMBOLS` and passes `type: isCrypto ? "crypto" : "stock"` when invoking `asset-quote`.

### B. Static `liveQuotes` & Unupdated FX in Orders Consolidator + Crypto Accounting
- **Files**:
  - `src/features/transactionsConsolidator/ordersEngine.ts`
  - `src/pages/TransactionsConsolidator.tsx`
  - `src/pages/CryptoAccountingDashboard.tsx`
  - `src/services/ExchangeOrdersSyncService.ts`
  - `src/services/CryptoOrdersBridgeService.ts`
  - `src/features/cryptoAccounting/{cryptoAccountingEngine,cryptoCostBasisEngine,cryptoDisposalsEngine,cryptoAlertEngine,cryptoReconciliationEngine,automatedTradingDetector}.ts`
- **Root Cause**:
  - `ordersEngine.ts` initialized `liveQuotes` with old prices (`BTC: 78243.14`, `ETH: 2465.48`, `TSLA: 379.74`, etc.) and FX (`5.0740` / `5.7838`), and **`setLiveQuotes()` was never called anywhere**.
  - `getAssetSummaries()` multiplied every `currentPriceUSD` by `fx`, which would corrupt B3 `.SA` stocks if live BRL prices were injected without currency awareness.
  - Fallback `declaredAssets` in `TransactionsConsolidator.tsx` listed `Mercado Bitcoin::BTC` instead of `ETH`, and forms used `5.8069`.
  - `cryptoAccountingEngine.ts` and helpers defaulted to `5.0740` / `5.8069` with no `setFxRate` on the top-level engine.
- **Fix**:
  - Added `setLiveUsdBrl()`, `FALLBACK_USD_BRL`, and `isBrlAsset` handling (`category === "stocks_br"` or `.SA`) in `ordersEngine.ts`.
  - Added `refreshLiveMarketQuotes()` on mount and sync in `TransactionsConsolidator.tsx` to populate `ordersConsolidatorEngine.setLiveQuotes(...)` and live FX.
  - Added `setFxRate()` on `CryptoAccountingEngine` and live USD/BRL loading in `CryptoAccountingDashboard.tsx` and `ExchangeOrdersSyncService.ts`.

### C. `src/lib/fx.ts` Cache Poisoning & `1:1` USD Bug
- **File**: `src/lib/fx.ts`
- **Root Cause**: If all FX APIs failed, `fetchFxRatesToBRL()` wrote `{ BRL: 1 }` to `localStorage` (`fx_rates_brl_v2`) for 5 minutes, and `getFxRate("USD", rates)` returned `1`.
- **Fix**: Cache is written only when `rates.USD` is valid, and `getFxRate("USD", rates)` falls back to `FALLBACK_USD_BRL` (`5.494`).

### D. `propagateConnectionValues` Empty-Label Wildcard Bug
- **File**: `src/hooks/useSnapshots.ts`
- **Root Cause**: `.or(\`name.ilike.%${provider}%,name.ilike.%${label}%\`)` evaluated `name.ilike.%%` when `conn.label` was `null`/`""`, matching arbitrary rows and breaking `.maybeSingle()`.
- **Fix**: Dynamically build `orFilters` excluding empty `label` and adding `provider.replace(/_/g, " ")`, with `.limit(1).maybeSingle()`.

### E. CORS-Blocked FX & Stale Fallbacks in Radar & Planning Modules
- **Files**: `src/features/etfRadar/marketData/etfMarketDataEngine.ts`, `src/features/etfRadar/backtests/etfBacktestEngine.ts`, `src/pages/RadarETF.tsx`, `src/hooks/useRadarData.ts`, `src/pages/RadarAssimetria.tsx`, `src/services/PortfolioCalculationService.ts`, `src/utils/portfolioProjections.ts`, `src/features/intelligentPlan/intelligentPlanEngine.ts`, `src/pages/IntelligentPlan.tsx`
- **Fixes**:
  - Replaced direct browser `https://query1.finance.yahoo.com/v8/finance/chart/BRL=X` in `ETFMarketDataEngine.getFxRateBRL()` with `CurrencyService.getUsdBrl()` -> `FALLBACK_USD_BRL`.
  - Passed dynamic `fxRate` into `etfBacktestEngine.runBacktest(...)`.
  - Added direct Binance `klines` fetch for crypto and live USD/BRL in `useRadarData.ts`.
  - Connected `RadarAssimetria.tsx` to `useFxRates()` and added `canonicalSourceKey()` to prevent duplicate API vs snapshot position summation.
  - Standardized fallback `5.45` -> `FALLBACK_USD_BRL` in calculation/projection services.

---

## 3. Known Operational Caveats (Production / External)

1. **Duplicate `va_connections` rows**: A provider (such as `mercado_bitcoin`) may have both an old `status: "error"` connection and a newer `status: "active"` connection in Supabase. Frontend filtering in `useVariableAssets.ts` and `VariableIncomeMoversDashboard.tsx` intentionally suppresses `error` positions whenever an `active` connection exists for the same provider—preserve that guard when adding new connection views.
2. **Edge Function Deployment Gap**: Always verify whether Supabase has the latest deployed `supabase/functions/variable-assets/index.ts` and `supabase/functions/asset-quote/index.ts`; do not assume `git push` deploys Edge Functions automatically.
3. **Deterministic Seed Modules**: `RadarETF` ETF prices/returns (`ETFMarketDataEngine.calculateMockDeterministicMetrics` and `HISTORICAL_ANNUAL_RETURNS`) are analytical seeds by design (only FX is live); fallback mock arrays in `IntelligentPlan.tsx`, `TransactionsConsolidator.tsx`, and `CryptoAccountingDashboard.tsx` only trigger when snapshot/DB state is empty.
4. **Windows Host Environment**: Local `node`, `npm`, `bun`, and `supabase` CLI binaries may be absent on this workstation; run static checks (`Select-String`, `git diff --check`) locally and rely on Lovable/CI for Vite build & Vitest execution when local runtimes are unavailable.
