import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  // `prisma generate` runs before a database exists (e.g. in the Docker build).
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
