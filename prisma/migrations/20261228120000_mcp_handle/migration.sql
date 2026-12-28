-- The personal part of a user's MCP link (/api/mcp/<handle>). Null until they
-- first open Settings. See ensureMcpHandle in src/lib/mcp/handle.ts.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "mcpHandle" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_mcpHandle_key" ON "User"("mcpHandle");
