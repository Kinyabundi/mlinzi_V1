import { join } from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Monorepo: trace workspace packages from the repo root when deploying.
  outputFileTracingRoot: join(__dirname, "..", ".."),
  poweredByHeader: false,
};

export default config;
