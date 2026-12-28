// This device's push token, kept client-side so it can be handed back when the
// user signs out: a shared phone must stop getting the last person's
// notifications.

const PUSH_TOKEN_KEY = "kcals.push-token";

export function rememberPushToken(token: string): void {
  try {
    localStorage.setItem(PUSH_TOKEN_KEY, token);
  } catch {}
}

/**
 * Drop this device's token on the server. It's forgotten locally only once the
 * server has confirmed, so a failed call is retried on the next launch. Never
 * throws; a no-op on the web, where no token was ever stored.
 */
export async function unregisterPush(): Promise<void> {
  try {
    const token = localStorage.getItem(PUSH_TOKEN_KEY);
    if (!token) return;
    const res = await fetch("/api/push/unregister", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      keepalive: true,
      signal: AbortSignal.timeout(4_000),
    });
    if (res.ok) localStorage.removeItem(PUSH_TOKEN_KEY);
  } catch {}
}
