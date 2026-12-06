import { NextResponse } from "next/server";
import { PolicyConfigSchema } from "@mlinzi/policy";
import { dashboardConfig } from "@/lib/config";
import { agentOrigin } from "@/lib/treasury";

export const dynamic = "force-dynamic";

/**
 * The policy the guardian enforces, read from the guardian itself (found via
 * ENS: agent-endpoint[a2a] on guardian.<team>). Its answer is untrusted
 * input, so it is validated before it is shown.
 */
export async function GET(): Promise<NextResponse> {
  try {
    const base = await agentOrigin(dashboardConfig(), "guardian", "a2a");
    const res = await fetch(`${base}/policy`, { signal: AbortSignal.timeout(60_000), cache: "no-store" });
    if (!res.ok) return NextResponse.json({ error: `Guardian answered ${res.status}` }, { status: 502 });
    const parsed = PolicyConfigSchema.safeParse(await res.json());
    if (!parsed.success) return NextResponse.json({ error: "Guardian sent a policy in an unexpected shape" }, { status: 502 });
    return NextResponse.json({ guardian: base, policy: parsed.data }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Couldn't reach the guardian (it may be waking up)" }, { status: 504 });
  }
}
