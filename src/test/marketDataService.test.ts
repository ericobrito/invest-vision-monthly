import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MarketDataService } from "../services/MarketDataService";
import { supabase } from "@/integrations/supabase/client";

// Mock supabase client
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: {
      invoke: vi.fn(),
    },
  },
}));

describe("MarketDataService", () => {
  let consoleLogSpy: any;

  beforeEach(() => {
    consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.clearAllMocks();
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
  });

  it("should retrieve USD-BRL exchange rate and log details", async () => {
    // Mock fetch for AwesomeAPI
    const mockResponse = {
      USDBRL: {
        bid: "5.4321",
        ask: "5.4330",
      },
    };
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    } as Response);

    const rate = await MarketDataService.getUsdBrl();

    expect(rate).toBe(5.4321);
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        usdbrl: 5.4321,
        source: "AwesomeAPI",
      })
    );
  });

  it("should retrieve Yahoo stock quote using fallback and log details", async () => {
    // Mock fetch to fail to force fallback
    global.fetch = vi.fn().mockRejectedValue(new Error("Network error"));

    // Mock supabase function invoke for yahoo quote
    const mockInvokeResponse = {
      data: {
        result: {
          price: 175.50,
          symbol: "AAPL",
          provider: "yahoo",
        },
      },
      error: null,
    };
    vi.mocked(supabase.functions.invoke).mockResolvedValue(mockInvokeResponse as any);

    const price = await MarketDataService.getQuote("AAPL");

    expect(price).toBe(175.50);
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol: "AAPL",
        marketPrice: 175.50,
        source: "Yahoo Finance",
      })
    );
  });

  it("should retrieve multiple quotes and compile them into a dictionary", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Network error"));

    vi.mocked(supabase.functions.invoke)
      .mockResolvedValueOnce({
        data: { result: { price: 175.50, symbol: "AAPL", provider: "yahoo" } },
        error: null,
      } as any)
      .mockResolvedValueOnce({
        data: { result: { price: 150.25, symbol: "GOOGL", provider: "yahoo" } },
        error: null,
      } as any);

    const quotes = await MarketDataService.getMultipleQuotes(["AAPL", "GOOGL"]);

    expect(quotes).toEqual({
      AAPL: 175.50,
      GOOGL: 150.25,
    });
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol: "AAPL",
        marketPrice: 175.50,
        source: "Yahoo Finance",
      })
    );
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol: "GOOGL",
        marketPrice: 150.25,
        source: "Yahoo Finance",
      })
    );
  });

  it("should look up ABTC11 using its B3 Yahoo Finance symbol", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("Network error"));
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { result: { price: 88.3, symbol: "ABTC11.SA", currency: "BRL", provider: "yahoo" } },
      error: null,
    } as any);

    const quotes = await MarketDataService.getMultipleQuotes(["ABTC11"]);

    expect(quotes).toEqual({ ABTC11: 88.3 });
    expect(supabase.functions.invoke).toHaveBeenCalledWith("asset-quote", {
      body: { action: "quote", symbol: "ABTC11.SA", provider: "yahoo", type: "stock" },
    });
  });

  it("uses ABTC11 highest known close even when Yahoo returns a higher intraday high", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ chart: { result: [{
      meta: { regularMarketPrice: 87.41, fiftyTwoWeekHigh: 136.79, currency: "BRL" },
      indicators: { quote: [{ high: [136.79] }] },
    }] } }) } as Response);
    const quotes = await MarketDataService.getPeakQuotes(["ABTC11.SA"]);
    expect(quotes["ABTC11.SA"]).toEqual({ currentPrice: 87.41, peakPrice: 130.18, currency: "BRL" });
  });

  it("keeps ABTC11 highest close when the quote comes from the fallback", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false } as Response);
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: { result: { price: 87.41, currency: "BRL" } }, error: null,
    } as any);
    const quotes = await MarketDataService.getPeakQuotes(["ABTC11"]);
    expect(quotes.ABTC11.peakPrice).toBe(130.18);
  });
});
