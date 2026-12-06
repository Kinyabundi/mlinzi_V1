import { NextResponse } from "next/server";
import { z } from "zod";
import { dashboardConfig } from "@/lib/config";
import { runBody, SCENARIO_IDS, type ScenarioId } from "@/lib/scenarios";
import { treasuryAgentUrl } from "@/lib/treasury";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const Body = z.object({ scenario: z.enum(SCENARIO_IDS as [string, ...string[]]) }).strict();

/**
 * Starts one treasury cycle on the agent. The dashboard holds no token: the
 * operator types RUN_TOKEN in the browser and it is passed through as-is.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return NextResponse.json({ error: "Enter the run token first" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Unknown scenario" }, { status: 400 });

  let base: string;
  try {
    base = await treasuryAgentUrl(dashboardConfig());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not find the agent in ENS" }, { status: 502 });
  }

  try {
    const res = await fetch(`${base}/run`, {
      method: "POST",
      headers: { authorization: auth, "content-type": "application/json" },
      body: JSON.stringify(runBody(parsed.data.scenario as ScenarioId)),
      signal: AbortSignal.timeout(170_000),
      cache: "no-store",
    });
    const body: unknown = await res.json().catch(() => null);
    if (res.status === 401) return NextResponse.json({ error: "Wrong run token" }, { status: 401 });
    if (res.status === 409) return NextResponse.json({ error: "A run is already in progress" }, { status: 409 });
    if (res.status === 400) {
      const message = body && typeof body === "object" ? (body as Record<string, unknown>).message : undefined;
      const text = Array.isArray(message) ? message.join("; ") : typeof message === "string" ? message : "Agent refused the request";
      return NextResponse.json({ error: text.slice(0, 300) }, { status: 400 });
    }
    if (!res.ok) return NextResponse.json({ error: `Agent answered ${res.status}` }, { status: 502 });
    return NextResponse.json({ agent: base, report: body }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The agent didn't answer in time (it may be waking up — try again)" }, { status: 504 });
  }
}
