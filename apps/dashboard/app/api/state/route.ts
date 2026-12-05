import { NextResponse } from "next/server";
import { dashboardConfig } from "@/lib/config";
import { buildState, type DashboardState } from "@/lib/state";

export const dynamic = "force-dynamic";

// Many viewers, one mirror-node fetch: share a snapshot for a few seconds.
const TTL_MS = 3_000;
let cache: { at: number; state: Promise<DashboardState> } | undefined;

export async function GET(): Promise<NextResponse> {
  const now = Date.now();
  if (!cache || now - cache.at > TTL_MS) {
    cache = { at: now, state: buildState(dashboardConfig()) };
  }
  try {
    return NextResponse.json(await cache.state, { headers: { "cache-control": "no-store" } });
  } catch {
    cache = undefined;
    return NextResponse.json({ error: "Could not read from the Hedera mirror node" }, { status: 502 });
  }
}
