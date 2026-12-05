import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/** apps/treasury-agent/mandate.json — same path from src/ (tests) and dist/ (runtime). */
export const MANDATE_FILE = join(__dirname, "..", "..", "mandate.json");

export const MandateSchema = z.object({
  role: z.string().min(1),
  goals: z.array(z.string().min(1)).min(1),
  hotTargetUsdc: z.number().nonnegative(),
});
export type Mandate = z.infer<typeof MandateSchema>;

export function loadMandate(file: string = MANDATE_FILE): Mandate {
  return MandateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
