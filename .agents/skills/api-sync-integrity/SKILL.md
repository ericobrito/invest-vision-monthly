---
name: api-sync-integrity
description: >-
  Consult this skill before modifying any API integration, Supabase Edge Function,
  FX currency conversion, live market quote fetch, exchange sync, snapshot propagation,
  orders consolidator, crypto accounting engine, or radar/performance dashboard in
  invest-vision-monthly. Enforces single-source-of-truth invariants discovered during
  the full codebase API audit so updates do not break calculations or reintroduce stale data.
---

# API Sync & Calculation Integrity Guardrails

Before editing any data-fetching, FX, sync, snapshot, or valuation code in this repository, read the architecture & findings reference at [audit-findings-and-architecture.md](./references/audit-findings-and-architecture.md) and apply the zero-regression protocol in `../change-impact-guardrails/SKILL.md`.

## Non-Negotiable Invariants (Do Not Break)

### 1. FX (USD/BRL) Normalization & Fallbacks
- **Never hardcode stale FX literals** (`5.0740`, `5.7838`, `5.8069`, `5.45`) in live calculation engines, forms, or hooks. Always resolve live USD/BRL (`CurrencyService.getUsdBrl()`, `useFxRates()`, or `MarketDataService.getUsdBrl()`) and fall back strictly to `FALLBACK_USD_BRL` from `src/config/marketDefaults.ts`.
  *(Historical trade fixtures inside `src/features/transactionsConsolidator/defaultOrdersData.ts` intentionally keep their execution-date `fxRate` and must not be overwritten.)*
- **Never cache empty FX objects**: `fetchFxRatesToBRL()` in `src/lib/fx.ts` must only cache to `localStorage` when `rates.USD` is present, and `getFxRate("USD", rates)` must fall back to `FALLBACK_USD_BRL`—never return `1` for missing `USD`.
- **Never call Yahoo Finance directly from browser without a proxy/backend**: URLs like `https://query1.finance.yahoo.com/...` fail CORS in browsers (e.g., broken `BRL=X` call previously in `etfMarketDataEngine.ts`). Use AwesomeAPI / Frankfurter via `src/lib/fx.ts` for FX and Binance/Coinbase/`asset-quote` for quotes.

### 2. Quote Routing & Crypto Collision Protection
- **Never let plain crypto tickers hit Yahoo Equity search without `-USD`**: Calling Yahoo with `"BTC"` resolves to the US ETF **Grayscale Bitcoin Mini Trust (`BTC`)** instead of Bitcoin (`BTC-USD`). Both `supabase/functions/asset-quote/index.ts` and `MarketDataService` must treat known crypto symbols (`KNOWN_CRYPTOS` / `CRYPTO_SYMBOLS` / `type: "crypto"`) via Binance/Coinbase/`${SYM}-USD` first.
- **Respect currency boundaries**:
  - CoinGecko `simple/price` returns `brl` first unless USD is requested. Never feed a BRL quote into a field multiplied by `fxRate` (as `ordersEngine.ts` `liveQuotes` expects USD for `stocks_us`/`crypto` and treats `stocks_br`/`.SA` as BRL with `fx = 1`).
  - Keep `ordersConsolidatorEngine.setLiveQuotes(...)` and `setLiveUsdBrl(...)` fed on mount and on manual sync (`TransactionsConsolidator.tsx`). Keep `cryptoAccountingEngine.setFxRate(...)` updated on mount and during `ExchangeOrdersSyncService.syncAllTrades()`.

### 3. Exchange Custody, Snapshot & Manual Data Integrity
- **Sacrosanct user records**: Never purge, overwrite, or deduplicate away records with `source` in `["MANUAL", "CSV", "CSV_IMPORT"]` or IDs starting with `ord_usr_`, `trade_usr_`, `csv_`.
- **Never fabricate missing trades or prices**: If `variable-assets` (`action: "sync_trades"`) returns without a `trades` array, flag `backendOutdated: true` and show `CustodyReconciliationBanner` instead of inventing synthetic trades.
- **Deduplicate exchange sources canonically & ignore failed duplicate connections**:
  - When merging `useVariableAssets` positions with snapshot positions (e.g., `RadarAssimetria.tsx`, `VariableIncomeMoversDashboard.tsx`), normalize source keys (`binance`, `coinbase`, `mercado_bitcoin`, `bybit`, `avenue`) case-insensitively and exclude `status === "error"` duplicate connections when an `active` connection exists for the same provider.
- **Preserve `CONNECTED` `appliedBRL` across normalization & UI**: `PortfolioCalculationService.calculateInvestmentMetrics`, `resolveInvestmentTotals`, `InvestmentNormalizationService.normalizeSnapshot` (keep `mode !== "CONNECTED"` on the `DETAILED` dynamic override), and `InvestmentDetailDialog` must preserve account-level `appliedBRL` in `CONNECTED` mode instead of overwriting it with `sum(positions.appliedAmountBRL)`, because internal swaps (`USDT -> BTC/ETH`) do not represent new external capital. Compute per-coin `averagePrice` from real API + historical trades (`getBinanceOrderWeightedAverageUSD`), while deriving account `appliedBRL` from historical snapshot capital + new external fiat/BRL deposits only.
- **Deduplicate pre-API placeholders once `sync_trades` is live**: When `ExchangeOrdersSyncService` receives real Binance API executions (`bin_trade_6872597348`, `bin_trade_4517119793`/`94`), purge legacy `ord_bin_btc_2026_11_16` / `ord_bin_eth_2026_11_16` placeholders so Nov 16–17 orders are not double-counted.
- **Guard `propagateConnectionValues` currency conversion & `.or()` filters**: In `src/hooks/useSnapshots.ts` (`propagateConnectionValues`), convert non-BRL `invRow.applied` to BRL when changing `currency` to `"BRL"`, and never build `name.ilike.%${label}%` when `label` is empty (`%%` matches every row and breaks `.maybeSingle()`).

### 4. Backend Deploy Awareness
- Editing `supabase/functions/*/index.ts` only updates the Git repo. Changes to `supabase/functions/asset-quote/index.ts` and `supabase/functions/variable-assets/index.ts` **require deployment to Supabase** (via Lovable or Supabase CLI) before production clients see the new Edge Function behavior. Always keep client-side fallbacks safe even against an older deployed Edge Function.

## Mandatory Pre-Commit Checks

Run these checks before committing any change to services, engines, hooks, or Edge Functions:

1. **Search for reintroduced stale FX fallbacks or direct browser Yahoo fetches**:
   ```powershell
   Get-ChildItem -Path src,supabase -Recurse -File -Include *.ts,*.tsx |
     Select-String -Pattern "5\.074|5\.7838|5\.8069|query1\.finance\.yahoo\.com" |
     Select-Object Filename, LineNumber, Line
   ```
   Verify `5.074`, `5.7838`, `5.8069` appear **only** inside historical entries in `defaultOrdersData.ts`, and direct `query1.finance.yahoo.com` calls appear **only** inside Edge Functions (`supabase/functions/`) or URLs wrapped by CORS proxies—never bare browser `fetch(...)`.

2. **Check diff formatting & build/tests** (when Node/Bun is available):
   ```powershell
   git diff --check
   npm run build   # or bun run build
   npm test        # or bun test
   ```

3. **Smoke-test live Supabase Edge Functions** after deploying `supabase/functions/`:
   - Verify `asset-quote` returns Bitcoin's USD price (not Grayscale ETF ~$23) for `{ "action": "quote", "symbol": "BTC", "type": "crypto" }`.
   - Verify `asset-quote` returns valid quotes for US stocks (`AAPL`), B3 stocks (`PETR4.SA`), and `radar-tesouro` / `radar-assimetria` succeed.
