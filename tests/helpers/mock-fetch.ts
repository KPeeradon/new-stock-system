import { vi } from "vitest";

// Shared by the UI tests: replaces global fetch with a router you control.
export type Reply = { status: number; body: unknown };
export type Handler = (url: URL, init?: RequestInit) => Reply | undefined;

export function mockFetch(handler: Handler) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const reply = handler(url, init);
    if (!reply) throw new Error(`unmocked request: ${init?.method ?? "GET"} ${url.pathname}${url.search}`);
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

type FetchMock = ReturnType<typeof mockFetch>;

/** Calls made to `path` (optionally only with this HTTP method). */
export const callsTo = (fn: FetchMock, path: string, method?: string) =>
  fn.mock.calls.filter(
    (c) => new URL(String(c[0]), "http://localhost").pathname === path && (!method || (c[1] as RequestInit | undefined)?.method === method),
  );

export const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);
