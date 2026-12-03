import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The monorepo's single .env, at the repo root. */
export const ROOT_ENV_PATH = join(__dirname, "..", "..", ".env");

/**
 * Set KEY=value lines in the root .env, replacing existing lines or appending.
 * Also updates process.env so later steps in the same run see the values.
 * Never prints values.
 */
export function setEnvValues(values: Record<string, string>, path: string = ROOT_ENV_PATH): void {
  if (!existsSync(path)) {
    throw new Error(`${path} not found — copy .env.example to .env first`);
  }
  let lines = readFileSync(path, "utf8").split("\n");
  for (const [key, value] of Object.entries(values)) {
    if (!/^[A-Z0-9_]+$/.test(key)) throw new Error(`Bad env key: ${key}`);
    if (/[\r\n]/.test(value)) throw new Error(`Value for ${key} contains a newline`);
    const line = `${key}=${value}`;
    const i = lines.findIndex((l) => l.startsWith(`${key}=`));
    if (i >= 0) lines[i] = line;
    else lines = [...lines.filter((l, idx) => !(idx === lines.length - 1 && l === "")), line, ""];
    process.env[key] = value;
  }
  writeFileSync(path, lines.join("\n"), { mode: 0o600 });
  chmodSync(path, 0o600);
}

export const hasFlag = (flag: string) => process.argv.slice(2).includes(flag);

/** Set an env var only if it is non-blank. */
export const isSet = (key: string) => (process.env[key] ?? "").trim() !== "";
