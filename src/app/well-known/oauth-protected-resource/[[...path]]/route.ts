// RFC 9728 protected resource metadata for the MCP endpoint — served at
// /.well-known/oauth-protected-resource (and its /api/mcp path-suffixed form)
// via the rewrite in next.config.ts. A 401 from /api/mcp points here; this
// names the authorization server, which is kcals itself.

import { generateProtectedResourceMetadata } from "mcp-handler";

import { mcpResourceUrl, OAUTH_SCOPE } from "@/lib/oauth";
import { getRequestOrigin } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path?: string[] }> }
) {
  const origin = getRequestOrigin(req.headers);
  // The path after the well-known prefix is the resource's own, so a personal
  // link (/api/mcp/<handle>) describes itself. Whether the handle exists isn't
  // checked, so this can't be used to find out who has an account.
  const [, , handle = null] = (await params).path ?? [];
  const metadata = generateProtectedResourceMetadata({
    authServerUrls: [origin],
    resourceUrl: mcpResourceUrl(origin, handle),
    additionalMetadata: {
      resource_name: "kcals",
      scopes_supported: [OAUTH_SCOPE],
      bearer_methods_supported: ["header"],
    },
  });
  return Response.json(metadata, {
    headers: { "Cache-Control": "public, max-age=3600" },
  });
}
