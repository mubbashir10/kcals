// Dynamic Client Registration (RFC 7591), for assistants that predate
// client metadata documents. Open by design — registering grants nothing on
// its own; every connection still goes through the user's consent screen.

import { registerClient } from "@/lib/oauth";

const MAX_BODY_CHARS = 16_384;

export async function POST(req: Request) {
  const text = await req.text();
  let body: unknown = null;
  try {
    if (text.length <= MAX_BODY_CHARS) body = JSON.parse(text);
  } catch {
    // Not JSON — registerClient says so in the shape clients expect.
  }
  const result = await registerClient(body);
  return Response.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
