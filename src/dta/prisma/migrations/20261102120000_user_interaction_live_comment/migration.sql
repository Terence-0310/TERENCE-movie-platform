-- CreateTable
CREATE TABLE "UserInteraction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "movieId" TEXT NOT NULL,
    "episodeId" TEXT,
    "eventType" VARCHAR(20) NOT NULL,
    "watchSeconds" INTEGER NOT NULL DEFAULT 0,
    "completion" REAL NOT NULL DEFAULT 0,
    "weight" REAL NOT NULL,
    "source" VARCHAR(20),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveComment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "movieId" TEXT NOT NULL,
    "episodeId" TEXT,
    "videoTime" INTEGER NOT NULL,
    "content" VARCHAR(300),
    "reaction" VARCHAR(16),
    "status" VARCHAR(12) NOT NULL DEFAULT 'visible',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserInteraction_userId_createdAt_idx" ON "UserInteraction"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UserInteraction_movieId_eventType_idx" ON "UserInteraction"("movieId", "eventType");

-- CreateIndex
CREATE INDEX "UserInteraction_createdAt_idx" ON "UserInteraction"("createdAt");

-- CreateIndex
CREATE INDEX "LiveComment_movieId_episodeId_videoTime_idx" ON "LiveComment"("movieId", "episodeId", "videoTime");

-- CreateIndex
CREATE INDEX "LiveComment_userId_idx" ON "LiveComment"("userId");

-- AddForeignKey
ALTER TABLE "UserInteraction" ADD CONSTRAINT "UserInteraction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserInteraction" ADD CONSTRAINT "UserInteraction_movieId_fkey" FOREIGN KEY ("movieId") REFERENCES "Movie"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserInteraction" ADD CONSTRAINT "UserInteraction_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "Episode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveComment" ADD CONSTRAINT "LiveComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveComment" ADD CONSTRAINT "LiveComment_movieId_fkey" FOREIGN KEY ("movieId") REFERENCES "Movie"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveComment" ADD CONSTRAINT "LiveComment_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "Episode"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Value constraints from the design (docs/design, mục 4.3) — not expressible in Prisma schema
ALTER TABLE "UserInteraction" ADD CONSTRAINT "UserInteraction_watchSeconds_check" CHECK ("watchSeconds" >= 0);
ALTER TABLE "UserInteraction" ADD CONSTRAINT "UserInteraction_completion_check" CHECK ("completion" >= 0 AND "completion" <= 1);
ALTER TABLE "LiveComment" ADD CONSTRAINT "LiveComment_videoTime_check" CHECK ("videoTime" >= 0);
ALTER TABLE "LiveComment" ADD CONSTRAINT "LiveComment_body_check" CHECK ("content" IS NOT NULL OR "reaction" IS NOT NULL);
