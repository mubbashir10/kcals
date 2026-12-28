// The MCP endpoint AI assistants connect to: https://kcals.app/api/mcp/<handle>,
// each user's personal link from Settings. The bare /api/mcp works too, for
// whoever signs in, and is what connectors added before personal links use.
//
// Stateless Streamable HTTP — every request stands alone, so it runs as an
// ordinary function. Requests must carry an OAuth access token from kcals's
// own authorization server (src/lib/oauth.ts); without one the 401 points the
// client at the discovery documents and the sign-in flow starts from there.

import { createMcpHandler, withMcpAuth } from "mcp-handler";

import { instructionsFor, registerKcalsTools, SERVER_INFO } from "@/lib/mcp/server";
import { mcpPath, verifyAccessToken } from "@/lib/oauth";
import { getRequestOrigin } from "@/lib/site";

// Food search fans out to USDA and Open Food Facts; give a slow one room.
export const maxDuration = 60;

// Built per request because the instructions name whose diary this is, which
// is how an assistant holding several people's connectors tells them apart.
function mcp(req: Request): Promise<Response> {
  const name = req.auth?.extra?.userName;
  return createMcpHandler(registerKcalsTools, {
    serverInfo: SERVER_INFO,
    instructions: instructionsFor(typeof name === "string" ? name : null),
  })(req);
}

// Wrapped per request so the 401's metadata URL names the same origin and link
// as the OAuth documents, which derive theirs from the request too.
async function handler(
  req: Request,
  { params }: { params: Promise<{ link?: string[] }> }
): Promise<Response> {
  const [handle = null, ...rest] = (await params).link ?? [];
  if (rest.length > 0) return new Response("Not found", { status: 404 });

  return withMcpAuth(
    mcp,
    (_req, token) => (token ? verifyAccessToken(token, handle) : undefined),
    {
      required: true,
      resourceUrl: getRequestOrigin(req.headers),
      resourceMetadataPath: `/.well-known/oauth-protected-resource${mcpPath(handle)}`,
    }
  )(req);
}

export { handler as GET, handler as POST, handler as DELETE };
