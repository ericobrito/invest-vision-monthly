---
name: change-impact-guardrails
description: >-
  Consult this skill BEFORE modifying any snapshot, investment, persistence,
  calculation, or dialog component in invest-vision-monthly (especially useSnapshots.ts,
  useUpdateInvestment.ts, InvestmentNormalizationService.ts, PortfolioCalculationService.ts,
  investments.ts, InvestmentEditDialog.tsx, SnapshotDialog.tsx, InvestmentTable.tsx,
  or InvestmentDetailDialog.tsx). Enforces blast-radius tracing, mode-matrix invariants,
  persistence safety, and regression protection to avoid breaking other features on edits.
---

# Change-Impact & Zero-Regression Guardrails

Follow this protocol before editing any core state, persistence, calculation, or UI flow in `invest-vision-monthly`.

## 1. Mandatory Pre-Edit Blast-Radius Check

Before changing a shared function or hook, trace and document mentally **all callers** across:

| Dimension | Variants You Must Check |
| :--- | :--- |
| **Investment Modes** | `CONSOLIDATED` (manual total), `DETAILED` (`investment_positions` sum), `CONNECTED` (live `va_positions` + account-level `appliedBRL`) |
| **Temporal Scope** | Historical months (`< currentCalendarMonth` — **must stay frozen**) vs Active month (`== currentCalendarMonth` — live FX & quotes only) |
| **Write Paths** | Row edit (`InvestmentEditDialog` -> `useUpdateInvestment`), Month edit/copy (`SnapshotDialog` -> `useSaveSnapshot`, note it **re-creates row UUIDs**), Auto-sync (`variable-assets` `sync_all`, `propagateConnectionValues`) |
| **Read Consumers** | `InvestmentTable` (table + cards + `nativeAppliedOf` + `brlAppliedOf`), `InvestmentDetailDialog`, `SummaryCards`, `ContributionEvolutionChart`, `AssetEvolutionChart`, `VariableIncomeMoversDashboard` |

## 2. Hard Invariants That Must Never Break

### A. Live `va_positions` vs Copied `investment_positions` Precedence
- When a new month is created via *"Copiar do mês anterior"* (`useSaveSnapshot`), copied rows may exist in `investment_positions` for `CONNECTED` exchanges (Binance, Coinbase, Mercado Bitcoin).
- For the **active current month (`liveInvestmentIds`)**, live `va_positions` (`rawPos.length > 0`) MUST take precedence over stale `investment_positions`; never gate live `CONNECTED` processing behind `if (!positionsByInvestment.has(inv.id))` alone.
- Conversely, for **historical months (`!liveInvestmentIds.has(inv.id)`)**, NEVER run `va_positions` overrides or live quote mutations.

### B. Preserve `connection_id` Across Reads & Edits
- If `useSnapshots.ts` resolves `matchedConnId` by provider name because `inv.connection_id` in DB is `NULL`, assign `inv.connection_id = matchedConnId` on the in-memory `inv` object before `InvestmentNormalizationService.normalizeSnapshot(...)`.
- Otherwise `InvestmentEditDialog` receives `connectionId === ""` and `useUpdateInvestment` wipes `connection_id` back to `null` on save.

### C. Safe Persistence & No Fire-and-Forget Side Effects in `queryFn`
- Never mark a `sessionStorage` heal flag *before* `await supabase.from(...).update(...)` succeeds without error.
- Avoid adding new read-time auto-mutations or brittle `localStorage`-only heuristics; when DB updates are needed, `await` the call, check `{ error }`, and update the in-memory record synchronously so the immediate render matches DB state.
- When `useUpdateInvestment` saves a blank/cleared `applied`, remove any stale `invest_vision_manual_applied_${invRow.id}` flag.

### D. Locale-Safe BRL Inputs & Currency Integrity
- Inputs labeled `(R$)` (`InvestmentEditDialog`, `SnapshotDialog`) represent **BRL**, even when the underlying investment displays foreign currency (`currency === "USD"`).
- Always parse both EN (`31014.57`) and PT-BR (`31.014,57`) numbers safely (`parseLocaleNumber` stripping thousands dots when comma is present).
- Never persist BRL values labeled as `"USD"` or divide BRL `applied` inputs by live FX inside `useUpdateInvestment`.

## 3. Minimal Diff & Mandatory Verification Checklist

1. **Keep edits strictly scoped**: Fix the exact layer causing the fault rather than adding compensatory patches in 4 UI components simultaneously.
2. **Protect `api-sync-integrity`**: Follow all FX, quote routing, manual/CSV preservation, and Edge Function deploy rules in `.agents/skills/api-sync-integrity/SKILL.md`.
3. **Update/Add Unit Tests**: Whenever touching `InvestmentNormalizationService`, `PortfolioCalculationService`, `resolveInvestmentTotals`, or sync math, add or update assertions in `src/test/`.
4. **Pre-Commit Verification**:
   - Run `git diff --check` and review `git diff` completely for unintended changes.
   - Run the `api-sync-integrity` `Select-String` regression check.
   - Run `npm test` / `npm run build` (or explicitly report if `node`/`npm`/`bun` are absent on this host so Lovable/CI verifies build & Vitest).
