import { Dashboard } from "@/components/dashboard";
import { dashboardConfig } from "@/lib/config";
import { buildState } from "@/lib/state";

export const dynamic = "force-dynamic";

export default async function Page() {
  const initial = await buildState(dashboardConfig());
  return <Dashboard initial={initial} />;
}
