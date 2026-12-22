import { describe, expect, it } from "vitest";
import { sumPortfolioAthProjection } from "@/lib/radarProjection";

describe("projeção do portfólio no topo histórico", () => {
  it("soma as posições projetadas em BRL, ponderadas pelo valor de cada ativo", () => {
    const result = sumPortfolioAthProjection([
      { userValueBRL: 1000, currentPrice: 100, ath: 150 },
      { userValueBRL: 2000, currentPrice: 20, ath: 25 },
    ]);
    expect(result).toEqual({ totalBRL: 4000, count: 2 });
  });

  it("preserva a conversão BRL da posição, sem somar preços nativos ou aplicar câmbio novamente", () => {
    expect(sumPortfolioAthProjection([
      { userValueBRL: 5000, currentPrice: 100, ath: 200 },
      { userValueBRL: 1000, currentPrice: 10, ath: 10 },
    ]).totalBRL).toBe(11000);
  });

  it("não trata cotações ausentes ou inválidas como projeções válidas", () => {
    expect(sumPortfolioAthProjection([
      { userValueBRL: undefined, currentPrice: 10, ath: 20 },
      { userValueBRL: 1000, currentPrice: 0, ath: 20 },
      { userValueBRL: NaN, currentPrice: 10, ath: 20 },
      { userValueBRL: 1000, currentPrice: 10, ath: Infinity },
    ])).toEqual({ totalBRL: 0, count: 0 });
    expect(sumPortfolioAthProjection([])).toEqual({ totalBRL: 0, count: 0 });
  });
});