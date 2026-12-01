import React from "react";
import { AlertTriangle, RefreshCw, FileSpreadsheet, Plus, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { CustodyDiscrepancy } from "@/services/ExchangeOrdersSyncService";

interface CustodyReconciliationBannerProps {
  backendOutdated: boolean;
  discrepancies: CustodyDiscrepancy[];
  isSyncing?: boolean;
  onSyncClick: () => void;
  onImportCsvClick?: () => void;
  onNewOrderClick?: () => void;
}

export const CustodyReconciliationBanner: React.FC<CustodyReconciliationBannerProps> = ({
  backendOutdated,
  discrepancies,
  isSyncing = false,
  onSyncClick,
  onImportCsvClick,
  onNewOrderClick,
}) => {
  const cryptoGaps = discrepancies.filter((d) => !d.isStablecoin);
  const stablePositions = discrepancies.filter((d) => d.isStablecoin);

  if (!backendOutdated && cryptoGaps.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-sm text-foreground">
                Reconciliação API Binance & Histórico de Ordens
              </span>
              {backendOutdated && (
                <Badge variant="outline" className="text-[10px] border-amber-500/50 text-amber-300 bg-amber-500/10">
                  Edge Function Supabase desatualizada (sync_trades pendente de deploy)
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground leading-relaxed">
              {backendOutdated
                ? "A API de saldos ao vivo da Binance já enxerga sua custódia atual, mas a função 'sync_trades' no Supabase ainda precisa ser republicada para puxar automaticamente suas últimas compras (Spot, Convert, PIX e Auto-Invest)."
                : "Detectamos diferença entre o saldo real em custódia na exchange (API) e o somatório das ordens registradas neste livro."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={onSyncClick}
            disabled={isSyncing}
            className="h-7 text-xs border-amber-500/40 hover:bg-amber-500/20"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1 ${isSyncing ? "animate-spin" : ""}`} />
            Reverificar API
          </Button>
          {onImportCsvClick && (
            <Button
              variant="outline"
              size="sm"
              onClick={onImportCsvClick}
              className="h-7 text-xs border-primary/40 text-primary hover:bg-primary/10"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
              Importar CSV Binance
            </Button>
          )}
          {onNewOrderClick && (
            <Button
              variant="default"
              size="sm"
              onClick={onNewOrderClick}
              className="h-7 text-xs"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Lançar Compra
            </Button>
          )}
        </div>
      </div>

      {cryptoGaps.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
          {cryptoGaps.map((d) => (
            <div
              key={`${d.broker}::${d.ticker}`}
              className="rounded-lg bg-background/70 border border-border/70 p-2.5 text-xs space-y-1"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-foreground">
                  {d.broker} · {d.ticker}
                </span>
                <Badge
                  variant="outline"
                  className={`font-mono text-[10px] ${
                    d.deltaQuantity > 0
                      ? "text-amber-300 border-amber-500/40"
                      : "text-cyan-300 border-cyan-500/40"
                  }`}
                >
                  {d.deltaQuantity > 0 ? `+${d.deltaQuantity}` : d.deltaQuantity} {d.ticker}
                </Badge>
              </div>
              <div className="flex justify-between text-[11px] text-muted-foreground font-mono">
                <span>API ao Vivo: {d.liveQuantity}</span>
                <span>Livro: {d.ledgerQuantity}</span>
              </div>
              {d.liveValueBRL > 0 && (
                <div className="text-[10px] text-muted-foreground flex items-center justify-between">
                  <span>Valor em Custódia: R$ {d.liveValueBRL.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  {d.lastSync && <span>{new Date(d.lastSync).toLocaleDateString("pt-BR")}</span>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {stablePositions.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground pt-1 border-t border-amber-500/20">
          <span className="flex items-center gap-1 text-emerald-400 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" /> Saldo Caixa API:
          </span>
          {stablePositions.map((s) => (
            <span key={`${s.broker}::${s.ticker}`} className="font-mono">
              {s.broker} {s.ticker}: <strong>{s.liveQuantity.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
