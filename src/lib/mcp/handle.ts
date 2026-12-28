// The personal part of a user's MCP link: kcals.app/api/mcp/<handle>.
//
// Assistants refuse two connectors with the same URL, so one Claude can only
// reach several people's diaries if each person has a URL of their own. The
// handle is a label, not a secret: whoever holds the link still has to sign in
// as its owner (see mayApprove in lib/oauth.ts).
//
// Server-side only.

import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";

/** "Zoë Khan" → "zoe". A name with no Latin letters or digits gets "diary". */
function handleBase(name: string | null): string {
  const first = (name ?? "").trim().split(/\s+/)[0];
  const slug = first
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 20);
  return slug || "diary";
}

/**
 * The user's handle, picked from their first name the first time it's needed.
 * It never changes after that, even if their name does: connectors already
 * added elsewhere point at it.
 */
export async function ensureMcpHandle(userId: string): Promise<string> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { name: true, mcpHandle: true },
  });
  if (user.mcpHandle) return user.mcpHandle;

  const base = handleBase(user.name);
  for (let n = 1; ; n++) {
    try {
      // Only fills an empty one, so two racing requests settle on one handle.
      await db.user.updateMany({
        where: { id: userId, mcpHandle: null },
        data: { mcpHandle: n === 1 ? base : `${base}-${n}` },
      });
      break;
    } catch (err) {
      const taken =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
      if (!taken) throw err;
    }
  }
  const { mcpHandle } = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { mcpHandle: true },
  });
  if (!mcpHandle) throw new Error("Couldn't create an assistant link");
  return mcpHandle;
}
