import type { CryptoTrade, OrderSide, TaxRegime, TransactionType } from "./types";

export interface RawOrderRow {
  date?: string;
  dateTime?: string;
  broker?: string;
  exchange?: string;
  asset?: string;
  pair?: string;
  symbol?: string;
  side?: string;
  type?: string;
  quantity?: number | string;
  price?: number | string;
  total?: number | string;
  grossValue?: number | string;
  fee?: number | string;
  feeAsset?: string;
  orderId?: string;
  tradeId?: string;
  country?: string;
}

export const KNOWN_BROKERS_TAX_REGIME: Record<string, { regime: TaxRegime; country: string }> = {
  mercado_bitcoin: { regime: "NATIONAL", country: "BR" },
  mercadobitcoin: { regime: "NATIONAL", country: "BR" },
  foxbit: { regime: "NATIONAL", country: "BR" },
  novadax: { regime: "NATIONAL", country: "BR" },
  b3: { regime: "NATIONAL", country: "BR" },
  xp: { regime: "NATIONAL", country: "BR" },
  btg: { regime: "NATIONAL", country: "BR" },
  binance: { regime: "INTERNATIONAL", country: "CZ" },
  bybit: { regime: "INTERNATIONAL", country: "AE" },
  coinbase: { regime: "INTERNATIONAL", country: "US" },
  okx: { regime: "INTERNATIONAL", country: "SC" },
  kucoin: { regime: "INTERNATIONAL", country: "SC" },
  gateio: { regime: "INTERNATIONAL", country: "KY" },
  kraken: { regime: "INTERNATIONAL", country: "US" },
  avenue: { regime: "INTERNATIONAL", country: "US" },
};

export function getBrokerRegime(brokerName?: string): { regime: TaxRegime; country: string } {
  if (!brokerName) return { regime: "UNKNOWN", country: "XX" };
  const key = brokerName.toLowerCase().replace(/[^a-z0-9]/g, "");
  return KNOWN_BROKERS_TAX_REGIME[key] || { regime: "UNKNOWN", country: "XX" };
}

export function normalizeTicker(sym?: string): string {
  if (!sym) return "UNKNOWN";
  let s = sym.trim().toUpperCase();
  s = s.replace(/[-_]?(USDT|USDC|BRL|USD|EUR|BTC)$/i, "");
  if (!s) return sym.trim().toUpperCase();
  return s;
}

function parseNumericWithUnit(raw?: string): { num: number; unit: string } {
  if (!raw) return { num: 0, unit: "" };
  const cleaned = raw.trim().replace(/^"|"$/g, "");
  // Handle numbers with trailing unit like "0.00322677BTC" or "412.14 USDT" or "1.234,56"
  const match = cleaned.match(/^(-?[\d.,]+)\s*([A-Za-z]*)$/);
  if (!match) {
    const n = parseFloat(cleaned.replace(",", "."));
    return { num: Number.isFinite(n) ? n : 0, unit: "" };
  }
  let numStr = match[1];
  // If both . and , exist (e.g. 1.234,56), treat . as thousand sep and , as decimal
  if (numStr.includes(",") && numStr.includes(".")) {
    if (numStr.lastIndexOf(",") > numStr.lastIndexOf(".")) {
      numStr = numStr.replace(/\./g, "").replace(",", ".");
    } else {
      numStr = numStr.replace(/,/g, "");
    }
  } else if (numStr.includes(",")) {
    numStr = numStr.replace(",", ".");
  }
  const num = parseFloat(numStr);
  return { num: Number.isFinite(num) ? num : 0, unit: (match[2] || "").toUpperCase() };
}

export function parseCSVText(csvText: string, defaultBroker = "Binance"): CryptoTrade[] {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length <= 1) return [];

  const delimiter = lines[0].includes(";") && !lines[0].includes(",") ? ";" : lines[0].includes("\t") ? "\t" : ",";
  const header = lines[0].toLowerCase().split(delimiter).map((h) => h.trim().replace(/^"|"$/g, ""));
  const findColIndex = (...keywords: string[]): number => {
    return header.findIndex((h) => keywords.some((kw) => h.includes(kw)));
  };

  const dateIdx = findColIndex("date", "data", "time", "horario");
  const assetIdx = findColIndex("asset", "ativo", "symbol", "pair", "market", "moeda", "coin");
  const sideIdx = findColIndex("side", "operacao", "tipo", "type", "buy/sell");
  const qtyIdx = findColIndex("executed", "quantity", "qtd", "quantidade");
  const priceIdx = findColIndex("price", "preco", "cotacao", "rate");
  const feeIdx = findColIndex("fee", "taxa", "comissao");
  const feeCoinIdx = findColIndex("fee coin", "moeda taxa", "fee asset");
  const totalIdx = findColIndex("amount", "total", "valor", "gross", "bruto", "net");
  const sellColIdx = findColIndex("sell", "vendido", "from");
  const buyColIdx = findColIndex("buy", "comprado", "to");

  const trades: CryptoTrade[] = [];
  const brokerMeta = getBrokerRegime(defaultBroker);

  for (let i = 1; i < lines.length; i++) {
    const row = lines[i].split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (row.length < 2) continue;

    const rawDate = dateIdx >= 0 ? row[dateIdx] : new Date().toISOString();
    const isoDate = new Date(rawDate).toString() !== "Invalid Date" ? new Date(rawDate).toISOString() : new Date().toISOString();

    // Handle Binance Convert CSV format (Sell / Buy columns)
    if (sellColIdx >= 0 && buyColIdx >= 0 && qtyIdx < 0) {
      const sellParsed = parseNumericWithUnit(row[sellColIdx]);
      const buyParsed = parseNumericWithUnit(row[buyColIdx]);
      const stables = new Set(["USDT", "USDC", "FDUSD", "BUSD", "USD", "BRL"]);
      if (buyParsed.num > 0 && sellParsed.num > 0) {
        const buyIsCrypto = buyParsed.unit && !stables.has(buyParsed.unit);
        const asset = buyIsCrypto ? buyParsed.unit : (sellParsed.unit || normalizeTicker(assetIdx >= 0 ? row[assetIdx] : "BTC"));
        const side: OrderSide = buyIsCrypto ? "BUY" : "SELL";
        const qty = buyIsCrypto ? buyParsed.num : sellParsed.num;
        const grossRaw = buyIsCrypto ? sellParsed.num : buyParsed.num;
        const quoteUnit = buyIsCrypto ? sellParsed.unit : buyParsed.unit;
        const grossValue = quoteUnit === "BRL" ? grossRaw / 5.5 : grossRaw;
        const price = qty > 0 ? grossValue / qty : 0;

        trades.push({
          id: `csv_conv_${isoDate}_${asset}_${qty}`,
          broker: defaultBroker,
          dateTime: isoDate,
          asset,
          quantity: qty,
          side,
          price,
          grossValue,
          fee: 0,
          feeAsset: quoteUnit || "USD",
          netValue: grossValue,
          quoteCurrency: "USD",
          transactionType: "CONVERSION",
          country: brokerMeta.country,
          source: "CSV",
          notes: `Importado CSV Convert ${defaultBroker}: ${sellParsed.num} ${sellParsed.unit} → ${buyParsed.num} ${buyParsed.unit}`,
        });
      }
      continue;
    }

    const rawAsset = assetIdx >= 0 ? row[assetIdx] : "BTC";
    const rawSide = sideIdx >= 0 ? row[sideIdx]?.toUpperCase() : "BUY";
    const qtyParsed = qtyIdx >= 0 ? parseNumericWithUnit(row[qtyIdx]) : { num: 0, unit: "" };
    const priceParsed = priceIdx >= 0 ? parseNumericWithUnit(row[priceIdx]) : { num: 0, unit: "" };
    const feeParsed = feeIdx >= 0 ? parseNumericWithUnit(row[feeIdx]) : { num: 0, unit: "" };
    const totalParsed = totalIdx >= 0 ? parseNumericWithUnit(row[totalIdx]) : { num: qtyParsed.num * priceParsed.num, unit: "" };

    if (Number.isNaN(qtyParsed.num) || qtyParsed.num <= 0) continue;

    const side: OrderSide = rawSide.includes("SELL") || rawSide.includes("VENDA") ? "SELL" : "BUY";
    const asset = qtyParsed.unit || normalizeTicker(rawAsset);
    const quoteHint = totalParsed.unit || (rawAsset.toUpperCase().endsWith("BRL") ? "BRL" : "USD");

    const rawPrice = priceParsed.num > 0 ? priceParsed.num : (qtyParsed.num > 0 ? totalParsed.num / qtyParsed.num : 0);
    const rawTotal = totalParsed.num > 0 ? totalParsed.num : qtyParsed.num * rawPrice;

    const fxDivisor = quoteHint === "BRL" ? 5.5 : 1;
    const price = rawPrice / fxDivisor;
    const grossValue = rawTotal / fxDivisor;
    const fee = feeParsed.num / (feeParsed.unit === "BRL" ? 5.5 : 1);
    const feeAsset = (feeCoinIdx >= 0 ? row[feeCoinIdx] : feeParsed.unit) || "USD";
    const netValue = side === "BUY" ? grossValue + fee : grossValue - fee;

    trades.push({
      id: `csv_${isoDate}_${asset}_${side}_${qtyParsed.num}`,
      broker: defaultBroker,
      dateTime: isoDate,
      asset,
      quantity: qtyParsed.num,
      side,
      price,
      grossValue,
      fee,
      feeAsset: feeAsset.toUpperCase(),
      netValue,
      quoteCurrency: "USD",
      transactionType: "SPOT",
      country: brokerMeta.country,
      source: "CSV",
      notes: `Importado CSV ${defaultBroker} (${rawAsset})`,
    });
  }

  return trades;
}

export function normalizeRawTrade(raw: RawOrderRow, fallbackBroker = "Exchange"): CryptoTrade {
  const broker = raw.broker || raw.exchange || fallbackBroker;
  const side: OrderSide = (raw.side || raw.type || "").toUpperCase().includes("SELL") || (raw.side || "").includes("VENDA") ? "SELL" : "BUY";

  const qty = typeof raw.quantity === "number" ? raw.quantity : parseFloat(String(raw.quantity || 0).replace(",", ".")) || 0;
  const price = typeof raw.price === "number" ? raw.price : parseFloat(String(raw.price || 0).replace(",", ".")) || 0;
  const fee = typeof raw.fee === "number" ? raw.fee : parseFloat(String(raw.fee || 0).replace(",", ".")) || 0;
  const gross = typeof raw.grossValue === "number" ? raw.grossValue : typeof raw.total === "number" ? raw.total : parseFloat(String(raw.total || raw.grossValue || 0).replace(",", ".")) || qty * price;

  const asset = normalizeTicker(raw.asset || raw.symbol || raw.pair || "BTC");
  const brokerMeta = getBrokerRegime(broker);

  let txType: TransactionType = "SPOT";
  const rawTypeUpper = (raw.type || "").toUpperCase();
  if (rawTypeUpper.includes("SWAP")) txType = "SWAP";
  else if (rawTypeUpper.includes("CONVERT") || rawTypeUpper.includes("CONVERSAO")) txType = "CONVERSION";
  else if (rawTypeUpper.includes("TRANSFER")) txType = "TRANSFER";
  else if (rawTypeUpper.includes("DEPOSIT")) txType = "DEPOSIT";
  else if (rawTypeUpper.includes("WITHDRAW")) txType = "WITHDRAWAL";
  else if (rawTypeUpper.includes("STAKING")) txType = "STAKING";
  else if (rawTypeUpper.includes("AIRDROP")) txType = "AIRDROP";
  else if (rawTypeUpper.includes("MINING")) txType = "MINING";

  return {
    id: `trade_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
    broker,
    dateTime: raw.dateTime || raw.date ? new Date(raw.dateTime || raw.date!).toISOString() : new Date().toISOString(),
    asset,
    quantity: qty,
    side,
    price,
    grossValue: gross,
    fee,
    feeAsset: raw.feeAsset || "USD",
    netValue: side === "BUY" ? gross + fee : gross - fee,
    quoteCurrency: "USD",
    orderId: raw.orderId,
    tradeId: raw.tradeId,
    transactionType: txType,
    country: raw.country || brokerMeta.country,
    source: "MANUAL",
  };
}
