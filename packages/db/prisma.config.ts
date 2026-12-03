import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "prisma/config";

// The monorepo keeps one .env at the root; load it for the Prisma CLI.
const rootEnv = join(__dirname, "..", "..", ".env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: join("prisma", "schema.prisma"),
});
