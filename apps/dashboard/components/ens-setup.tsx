"use client";

import { useState } from "react";
import { createPublicClient, createWalletClient, custom, http, parseAbi, type EIP1193Provider } from "viem";
import { sepolia } from "viem/chains";
import { sepoliaChain } from "@mlinzi/ens";

/**
 * One-time ENS delegation (ENSv2 Enhanced Access Control): the name's owner
 * grants the Mlinzi manager the right to set text, data and address records
 * on the name's PermissionedResolver — plus the matching admin bits, so the
 * manager can delegate narrower rights to each agent. Never ROLE_LINK or
 * ROLE_UPGRADE.
 */
const ROLE_SET_ADDRESS = 1n << 0n;
const ROLE_SET_TEXT = 1n << 4n;
const ROLE_SET_DATA = 1n << 24n;
const REGULAR = ROLE_SET_ADDRESS | ROLE_SET_TEXT | ROLE_SET_DATA;
export const MANAGER_ROLES = REGULAR | (REGULAR << 128n);

const abi = parseAbi([
  "function grantRootRoles(uint256 roleBitmap, address account) returns (bool)",
  "function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)",
]);

type Status = { kind: "idle" | "working" | "done" | "error"; text: string };

/** The injected wallet (MetaMask). Other libraries type window.ethereum loosely, so narrow it here. */
function injectedProvider(): EIP1193Provider | undefined {
  const eth: unknown = (window as { ethereum?: unknown }).ethereum;
  return eth && typeof eth === "object" && "request" in eth ? (eth as EIP1193Provider) : undefined;
}

export function EnsSetup({
  teamName,
  manager,
  rpcUrl,
  universalResolver,
}: {
  teamName: string;
  manager: `0x${string}`;
  rpcUrl: string;
  universalResolver: `0x${string}` | null;
}) {
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "" });
  const [tx, setTx] = useState<string | null>(null);

  async function grant() {
    try {
      const provider = injectedProvider();
      if (!provider) throw new Error("No browser wallet found — open this page in a browser with MetaMask.");
      setStatus({ kind: "working", text: "Connecting MetaMask…" });
      const pub = createPublicClient({ chain: sepoliaChain(universalResolver), transport: http(rpcUrl) });
      const wallet = createWalletClient({ chain: sepolia, transport: custom(provider) });
      const [account] = await wallet.requestAddresses();
      if (!account) throw new Error("No account selected");
      await wallet.switchChain({ id: sepolia.id });

      setStatus({ kind: "working", text: `Finding the resolver for ${teamName}…` });
      const resolver = await pub.getEnsResolver({ name: teamName });

      if (await pub.readContract({ address: resolver, abi, functionName: "hasRootRoles", args: [MANAGER_ROLES, manager] })) {
        setStatus({ kind: "done", text: "The manager already has these rights. Nothing to do." });
        return;
      }
      const canGrant = await pub.readContract({ address: resolver, abi, functionName: "hasRootRoles", args: [REGULAR << 128n, account] });
      if (!canGrant) throw new Error(`${account} can't grant these roles on ${teamName}'s resolver — connect the owner's account.`);

      setStatus({ kind: "working", text: "Confirm the transaction in MetaMask…" });
      const hash = await wallet.writeContract({ account, address: resolver, abi, functionName: "grantRootRoles", args: [MANAGER_ROLES, manager] });
      setTx(hash);
      setStatus({ kind: "working", text: "Waiting for Sepolia…" });
      await pub.waitForTransactionReceipt({ hash });
      const ok = await pub.readContract({ address: resolver, abi, functionName: "hasRootRoles", args: [MANAGER_ROLES, manager] });
      setStatus(ok ? { kind: "done", text: "Done. The manager can now write the agents' records." } : { kind: "error", text: "Transaction mined, but the roles aren't visible yet." });
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message.split("\n")[0] ?? "Failed" : "Failed" });
    }
  }

  return (
    <main className="mx-auto max-w-[720px] px-4 py-12">
      <h1 className="text-[32px] font-semibold tracking-tight">Delegate ENS records to Mlinzi</h1>
      <p className="mt-3 text-[17px] text-muted">
        You keep owning <strong className="text-ink">{teamName}</strong>. This one transaction lets the Mlinzi manager{" "}
        <span className="font-mono text-[14px]">{manager}</span> write the agents&apos; records — text, data and address — on your
        name&apos;s ENSv2 resolver, and pass narrower rights to each agent. It cannot transfer, relink or upgrade anything.
      </p>
      <ul className="mt-6 grid gap-2 rounded-xl border border-line bg-card p-5 text-[15px]">
        <li>✓ ROLE_SET_TEXT, ROLE_SET_DATA, ROLE_SET_ADDRESS (+ their admin roles, to delegate to agents)</li>
        <li>✗ not ROLE_LINK, ROLE_UPGRADE or ownership</li>
      </ul>
      <button
        type="button"
        onClick={() => void grant()}
        disabled={status.kind === "working"}
        className="mt-6 min-h-12 rounded-lg bg-ink px-6 text-[16px] font-semibold text-paper disabled:opacity-50"
      >
        {status.kind === "working" ? "Working…" : "Grant with MetaMask"}
      </button>
      {status.text && (
        <p className={`mt-4 text-[15px] ${status.kind === "error" ? "text-reject" : status.kind === "done" ? "text-allow" : "text-muted"}`}>
          {status.text}
        </p>
      )}
      {tx && (
        <a className="mt-2 block font-mono text-[13px] underline" href={`https://sepolia.etherscan.io/tx/${tx}`} target="_blank" rel="noreferrer">
          {tx} ↗
        </a>
      )}
    </main>
  );
}
