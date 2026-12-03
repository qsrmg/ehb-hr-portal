-- CreateTable
CREATE TABLE "Designation" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Designation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Designation_name_key" ON "Designation"("name");

-- Backfill: one entry for every designation already in use, so no employee loses theirs. Spellings that differ
-- only in case or surrounding spaces become one entry: the most common spelling, and on a tie the one with
-- capitals first (byte order, so "Software Engineer" wins over "software engineer").
INSERT INTO "Designation" ("name")
SELECT DISTINCT ON (lower(s."name")) s."name"
FROM (
    SELECT btrim("designation") AS "name", count(*) AS "holders"
    FROM "Employee"
    WHERE "designation" IS NOT NULL AND btrim("designation") <> ''
    GROUP BY btrim("designation")
) s
ORDER BY lower(s."name"), s."holders" DESC, s."name" COLLATE "C";
