/** `fetch` that gives up after `ms`, so one slow source can't hold a request. */
export function fetchWithTimeout(
  url: string | URL,
  ms: number,
  init?: RequestInit
): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
}
