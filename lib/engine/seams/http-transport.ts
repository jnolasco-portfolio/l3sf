// Injectable HTTP transport for the seams that talk to an external API.
//
// Two seams need it: the context7 seam (`lib/engine/seams/context7.ts`) and
// the web-search seam (`lib/engine/seams/web-search.ts`). Each needs three
// things the platform fetch does not give directly:
//
//   1. injectability, so a seam's tests never touch the network;
//   2. a response shape that is uniform across seams, so a seam's test can
//      build a response without knowing the other seam's shape;
//   3. a single place where the platform fetch is adapted.
//
// The contract is deliberately minimal: a GET-shaped request with headers,
// and a response carrying the status and the body.

/** The response shape the seams read. */
export interface HttpFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

/** The transport contract. Defaults to the platform fetch. */
export type HttpFetch = (
  url: string,
  init: {
    readonly headers: Readonly<Record<string, string>>;
    readonly method?: string;
  },
) => Promise<HttpFetchResponse>;

/** The platform fetch, adapted to the transport contract. */
export const defaultHttpFetch: HttpFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: { ...init.headers },
  });
  return {
    ok: response.ok,
    status: response.status,
    text: () => response.text(),
    json: () => response.json() as Promise<unknown>,
  };
};
