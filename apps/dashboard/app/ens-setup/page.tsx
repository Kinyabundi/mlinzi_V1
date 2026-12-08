import { EnsSetup } from "@/components/ens-setup";
import { dashboardConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default function Page() {
  const c = dashboardConfig();
  if (!c.ENS_TEAM_NAME || !c.ENS_MANAGER_ADDRESS) {
    return <main className="p-8">ENS_TEAM_NAME and ENS_MANAGER_ADDRESS must be configured.</main>;
  }
  return (
    <EnsSetup
      teamName={c.ENS_TEAM_NAME}
      manager={c.ENS_MANAGER_ADDRESS as `0x${string}`}
      rpcUrl={c.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com"}
      universalResolver={c.ENS_UNIVERSAL_RESOLVER ?? null}
    />
  );
}
