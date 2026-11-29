import { ClientError } from "@opencode/client";
import { timeRuntimePhase } from "./timings.js";

export type RuntimeOperation = "agent selection" | "model selection" | "session permissions read" | "session permissions update" | "prompt submission" | "completion wait" | "saved reply read";

/** Only fixed identifiers cross into persisted diagnostics, never raw fetch prose. */
export function transportCode(error: unknown): string | undefined {
  const seen = new Set<unknown>();
  for (let depth = 0; error && typeof error === "object" && depth < 6 && !seen.has(error); depth++) {
    seen.add(error);
    const value = error as { code?: unknown; name?: unknown; cause?: unknown };
    if (typeof value.code === "string" && ["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(value.code)) return value.code;
    if (value.name === "TimeoutError" || value.name === "AbortError") return value.name;
    error = value.cause;
  }
  return undefined;
}

export class RuntimeTransportError extends ClientError {
  constructor(readonly operation: RuntimeOperation, cause: ClientError) {
    super("Transport", { cause, detail: "Owned runtime request interrupted" });
  }
}

export async function runtimeOperation<T>(operation: RuntimeOperation, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const phases = { "agent selection": "agentSelection", "model selection": "modelSelection", "session permissions read": "permissionsRead",
    "session permissions update": "permissionsUpdate", "prompt submission": "promptSubmit", "completion wait": "completionWait", "saved reply read": "replyRead" } as const;
  try { return await timeRuntimePhase(phases[operation], run); }
  catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ClientError && error.reason === "Transport") throw new RuntimeTransportError(operation, error);
    throw error;
  }
}

export function runtimeRequestTimeout(input: RequestInfo | URL, init?: RequestInit): number {
  const url = input instanceof Request ? input.url : input.toString();
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  // Scans have a fifteen-minute service deadline; ordinary rounds still cancel
  // through their caller's five-minute signal. Do not cut scans short here.
  return method === "POST" && /\/session\/[^/]+\/(?:message|prompt|wait)(?:\?|$)/.test(url) ? 900_000 : 90_000;
}

/** The generated SDK passes a Request, not a URL plus RequestInit. */
export const runtimeFetch: typeof fetch = (input, init) => {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const timeout = AbortSignal.timeout(runtimeRequestTimeout(input, init));
  return fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
};
