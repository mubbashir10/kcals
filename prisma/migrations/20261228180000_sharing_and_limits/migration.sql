-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "shareWeight" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "OAuthGrant" ADD COLUMN     "previousRefreshHash" TEXT;

-- CreateTable
CREATE TABLE "UsageCounter" (
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UsageCounter_pkey" PRIMARY KEY ("userId","kind")
);

-- CreateIndex
CREATE UNIQUE INDEX "OAuthGrant_previousRefreshHash_key" ON "OAuthGrant"("previousRefreshHash");

-- CreateIndex
CREATE INDEX "CustomFood_createdById_createdAt_idx" ON "CustomFood"("createdById", "createdAt");

-- AddForeignKey
ALTER TABLE "UsageCounter" ADD CONSTRAINT "UsageCounter_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
