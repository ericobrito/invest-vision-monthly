import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Investment, MonthlySnapshot } from "@/data/investments";
import { resolveInvestmentTotals } from "@/data/investments";
import { computeDerivedFields, recalculateAllSnapshotVariations } from "@/hooks/useSnapshots";
import { fetchFxRatesToBRL, getFxRate } from "@/lib/fx";

interface UpdateParams {
  investmentName: string;
  snapshotMonth: string;
  updated: Investment;
  allSnapshots: MonthlySnapshot[];
}

export function useUpdateInvestment() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async ({ investmentName, snapshotMonth, updated, allSnapshots }: UpdateParams) => {
      const fxRates = await fetchFxRatesToBRL();

      const { data: snap } = await supabase
        .from("monthly_snapshots")
        .select("id")
        .eq("month", snapshotMonth)
        .single();
      if (!snap) throw new Error("Snapshot not found");

      let invRow: any = null;
      if (updated.id) {
        const { data: byId } = await supabase
          .from("investments")
          .select("*")
          .eq("id", updated.id)
          .maybeSingle();
        if (byId) invRow = byId;
      }
      if (!invRow) {
        const { data: invRows } = await supabase
          .from("investments")
          .select("*")
          .eq("snapshot_id", snap.id)
          .eq("name", investmentName);
        if (invRows && invRows.length > 0) invRow = invRows[0];
      }
      if (!invRow) throw new Error("Investment not found");

      const mode = updated.mode || "CONSOLIDATED";

      // Pre-compute BRL values on each position so DB is the audit source of truth.
      const nowIso = new Date().toISOString();
      const safeNum = (v: unknown): number => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
      };
      const positionsWithBRL = (updated.positions ?? [])
        .filter((p) => (p.symbol || "").trim().length > 0)
        .map((p) => {
          const rate = getFxRate(p.currency, fxRates);
          const rawValue = safeNum(p.currentValue);
          const currentValueBRL = rawValue * rate;
          console.log({
            symbol: p.symbol,
            quantity: p.quantity,
            currentPrice: p.currentPrice,
            currency: p.currency,
            rawValueUSD: rawValue,
            usdBrlRate: rate,
            currentValueBRL,
          });
          return {
            ...p,
            symbol: p.symbol.trim().toUpperCase(),
            quantity: safeNum(p.quantity),
            averagePrice: safeNum(p.averagePrice),
            currentPrice: safeNum(p.currentPrice),
            appliedAmount: safeNum(p.appliedAmount),
            currentValue: rawValue,
            fxRate: rate,
            fxRateAt: nowIso,
            currentValueBRL,
            appliedAmountBRL: safeNum(p.appliedAmount) * rate,
          };
        });

      let connectionAssets: any[] | undefined = undefined;
      if (mode === "CONNECTED" && updated.connectionId) {
        const { data: posRows } = await supabase
          .from("va_positions")
          .select("current_value")
          .eq("connection_id", updated.connectionId);
        if (posRows) {
          connectionAssets = posRows.map((r) => ({ currentValue: Number(r.current_value) || 0 }));
        }
      }

      // Resolve effective totals based on mode (BRL-normalized).
      const totals = resolveInvestmentTotals(
        {
          mode,
          value: updated.value,
          applied: updated.applied,
          valueBRL: updated.valueBRL,
          appliedBRL: updated.appliedBRL,
          positions: positionsWithBRL,
          currency: updated.currency || "BRL",
        },
        connectionAssets,
        fxRates,
      );

      console.log({
        investmentName: updated.name,
        investmentCurrentValueBRL: totals.valueBRL,
      });


      await supabase
        .from("investments")
        .update({
          name: updated.name,
          value: totals.valueBRL,
          applied: totals.appliedBRL ?? null,
          currency: "BRL",

          year_started: updated.yearStarted ?? null,
          total_return: updated.totalReturn ?? null,
          annual_return: updated.annualRate ?? updated.annualReturn ?? null,
          income_type: updated.incomeType || "fixed",
          region: updated.region || "brazil",
          include_in_variable_positions: updated.flags?.includeInVariablePositions === true,
          mode,
          institution: updated.institution ?? null,
          connection_id: updated.connectionId ?? null,
          value_mode: updated.valueMode || "MANUAL",
          linked_provider: updated.linkedAsset?.provider ?? null,
          linked_symbol: updated.linkedAsset?.symbol ?? null,
          quantity: updated.quantity ?? null,
          average_price: updated.averagePrice ?? null,
          current_price: updated.currentPrice ?? null,
          invested_amount: updated.investedAmount ?? null,
          last_price_at: updated.lastPriceAt ?? null,
        } as any)
        .eq("id", invRow.id)
        .throwOnError();

      try {
        if (typeof window !== "undefined" && window.localStorage) {
          const manualKey = `invest_vision_manual_applied_${invRow.id}`;
          if (totals.appliedBRL != null && totals.appliedBRL > 0) {
            window.localStorage.setItem(manualKey, String(totals.appliedBRL));
          } else {
            window.localStorage.removeItem(manualKey);
          }
        }
      } catch {}

      // Sync positions for DETAILED mode (delete all + reinsert is simpler/safer).
      await (supabase as any)
        .from("investment_positions")
        .delete()
        .eq("investment_id", invRow.id)
        .throwOnError();

      if (mode === "DETAILED" && positionsWithBRL.length > 0) {
        await (supabase as any)
          .from("investment_positions")
          .insert(
            positionsWithBRL.map((p, i) => ({
              investment_id: invRow.id,
              symbol: p.symbol,
              name: p.name || null,
              quantity: p.quantity,
              average_price: p.averagePrice,
              current_price: p.currentPrice,
              applied_amount: p.appliedAmount,
              current_value: p.currentValue,
              currency: p.currency || "BRL",
              current_value_brl: p.currentValueBRL,
              applied_amount_brl: p.appliedAmountBRL,
              fx_rate: p.fxRate,
              fx_rate_at: p.fxRateAt,
              provider: p.provider || null,
              sort_order: i,
              last_price_at: p.lastPriceAt || null,
              purchase_date: p.purchaseDate ? String(p.purchaseDate).substring(0, 10) : null,
            }))
          )
          .throwOnError();
      }

      // Recalculate snapshot totals using BRL values stored on investments.value
      const { data: allInvs } = await supabase
        .from("investments")
        .select("*")
        .eq("snapshot_id", snap.id);
      if (!allInvs) return;

      const total = allInvs.reduce((s, i) => s + Number(i.value), 0);

      for (const inv of allInvs) {
        const pct = total > 0 ? Number(((Number(inv.value) / total) * 100).toFixed(2)) : 0;
        await supabase.from("investments").update({ percentage: pct }).eq("id", inv.id).throwOnError();
      }

      const invData = allInvs.map(inv => ({
        name: inv.name,
        value: Number(inv.value),
        percentage: 0,
        applied: inv.applied != null ? Number(inv.applied) : undefined,
        totalReturn: inv.total_return != null ? Number(inv.total_return) : undefined,
        annualReturn: inv.annual_return != null ? Number(inv.annual_return) : undefined,
        yearStarted: inv.year_started ?? undefined,
        incomeType: (inv.income_type as "fixed" | "variable") || "fixed",
        region: (inv.region as "brazil" | "exterior") || "brazil",
        currency: inv.currency || "BRL",
      }));

      const derived = computeDerivedFields(invData, allSnapshots, snapshotMonth, fxRates);

      await supabase
        .from("monthly_snapshots")
        .update({
          total: derived.total,
          change_value: derived.changeValue ?? null,
          change_percentage: derived.changePercentage ?? null,
          fixed_income: derived.fixedIncome ?? null,
          variable_income: derived.variableIncome ?? null,
          brazil: derived.brazil ?? null,
          exterior: derived.exterior ?? null,
          growth_2025: derived.growth2025 ?? null,
        })
        .eq("id", snap.id)
        .throwOnError();

      await recalculateAllSnapshotVariations();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["snapshots"] });
    },
  });
}


