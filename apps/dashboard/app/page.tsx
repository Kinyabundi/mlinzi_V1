import { Dashboard } from "@/components/dashboard";
import { dashboardConfig } from "@/lib/config";
import { buildState } from "@/lib/state";

export const dynamic = "force-dynamic";

export default async function Page() {
  const config = dashboardConfig();
  const initial = await buildState(config);
  return (
    <Dashboard
      initial={initial}
      walletProjectId={config.WALLETCONNECT_PROJECT_ID ?? null}
      approverAccountId={config.APPROVER_ACCOUNT_ID}
    />
  );
}
