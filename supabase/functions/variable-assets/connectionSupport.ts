export class RequestError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    if (typeof record.error === "string") return record.error;
  }
  return "Não foi possível concluir a operação. Tente novamente.";
}

export function connectionRecords(
  userId: string | undefined,
  input: { provider: string; label?: string; api_key: string; api_secret: string; passphrase?: string },
) {
  if (!userId) throw new RequestError("Entre na sua conta para conectar a corretora.", 401);
  if (!input.api_key?.trim() || !input.api_secret?.trim()) {
    throw new RequestError("Informe a chave e o segredo da corretora.");
  }
  return {
    connection: { provider: input.provider, label: input.label ?? null, status: "active", user_id: userId },
    credentials: {
      api_key: input.api_key,
      api_secret: input.api_secret,
      passphrase: input.passphrase ?? null,
      user_id: userId,
    },
  };
}