import { describe, expect, it } from "vitest";
import { connectionRecords, errorMessage, RequestError } from "../../supabase/functions/variable-assets/connectionSupport";

describe("exchange connection registration", () => {
  const input = { provider: "mercado_bitcoin", label: "Bitcoin", api_key: "test-key", api_secret: "test-secret" };

  it("assigns the authenticated owner to the connection and credentials", () => {
    const result = connectionRecords("authenticated-owner", input);
    expect(result.connection.user_id).toBe("authenticated-owner");
    expect(result.credentials.user_id).toBe("authenticated-owner");
    expect(result.connection.provider).toBe("mercado_bitcoin");
  });

  it("does not allow missing authentication or a client-supplied owner", () => {
    expect(() => connectionRecords(undefined, { ...input, user_id: "forged-owner" } as typeof input)).toThrow(RequestError);
    const result = connectionRecords("authenticated-owner", { ...input, user_id: "forged-owner" } as typeof input);
    expect(result.connection.user_id).toBe("authenticated-owner");
  });

  it("preserves the database error instead of returning [object Object]", () => {
    expect(errorMessage({ message: 'null value in column "user_id" violates not-null constraint', code: "23502" }))
      .toBe('null value in column "user_id" violates not-null constraint');
    expect(errorMessage(new Error("MB balances: 500"))).toBe("MB balances: 500");
  });

  it("rejects blank credentials before creating a connection", () => {
    expect(() => connectionRecords("authenticated-owner", { ...input, api_secret: " " })).toThrow(RequestError);
  });
});