"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { DAppConnector } from "@hashgraph/hedera-wallet-connect";

/**
 * HashPack (or any Hedera WalletConnect wallet) for the human approver.
 * The dashboard builds a ScheduleSign transaction; the wallet signs and
 * submits it. The approver's key never leaves the wallet.
 */

export interface WalletState {
  ready: boolean;
  accountId: string | null;
  isApprover: boolean;
  busy: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  /** Sign a pending schedule as the approver. Returns the receipt status. */
  approve: (scheduleId: string) => Promise<string>;
}

const WalletContext = createContext<WalletState | null>(null);

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function WalletProvider({
  projectId,
  approverAccountId,
  children,
}: {
  projectId: string | null;
  approverAccountId: string;
  children: React.ReactNode;
}) {
  const connector = useRef<DAppConnector | null>(null);
  const [ready, setReady] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshAccount = useCallback(() => {
    const signer = connector.current?.signers[0];
    setAccountId(signer ? signer.getAccountId().toString() : null);
  }, []);

  // Load WalletConnect in the browser only, and restore an existing session.
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    (async () => {
      const [{ DAppConnector, HederaJsonRpcMethod, HederaSessionEvent, HederaChainId }, { LedgerId }] = await Promise.all([
        import("@hashgraph/hedera-wallet-connect"),
        import("@hiero-ledger/sdk"),
      ]);
      const dapp = new DAppConnector(
        {
          name: "Mlinzi",
          description: "Co-sign escalated treasury moves",
          url: window.location.origin,
          icons: [`${window.location.origin}/icon.svg`],
        },
        LedgerId.TESTNET,
        projectId,
        Object.values(HederaJsonRpcMethod),
        [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
        [HederaChainId.Testnet],
      );
      await dapp.init({ logger: "error" });
      if (cancelled) return;
      connector.current = dapp;
      refreshAccount();
      setReady(true);
    })().catch((e: unknown) => setError(message(e)));
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshAccount]);

  const connect = useCallback(async () => {
    if (!connector.current) return;
    setError(null);
    try {
      await connector.current.openModal();
      refreshAccount();
    } catch (e) {
      setError(message(e));
    }
  }, [refreshAccount]);

  const disconnect = useCallback(async () => {
    await connector.current?.disconnectAll().catch(() => undefined);
    setAccountId(null);
  }, []);

  const approve = useCallback(
    async (scheduleId: string) => {
      const dapp = connector.current;
      const signer = dapp?.signers.find((s) => s.getAccountId().toString() === accountId);
      if (!signer) throw new Error("Connect the approver's wallet first");
      if (accountId !== approverAccountId) throw new Error(`Connected ${accountId}, but the approver is ${approverAccountId}`);
      setBusy(true);
      setError(null);
      try {
        const { AccountId, Client, ScheduleSignTransaction, ScheduleId, TransactionId } = await import("@hiero-ledger/sdk");
        // The WalletConnect signer doesn't populate node IDs, so freeze ourselves:
        // payer = the approver, nodes = a few from the SDK's built-in testnet list.
        const testnet = Client.forTestnet();
        const nodes = Object.values(testnet.network)
          .map((n) => (typeof n === "string" ? AccountId.fromString(n) : n))
          .slice(0, 5);
        testnet.close();
        const tx = new ScheduleSignTransaction()
          .setScheduleId(ScheduleId.fromString(scheduleId))
          .setTransactionId(TransactionId.generate(AccountId.fromString(accountId)))
          .setNodeAccountIds(nodes)
          .freeze();
        const response = await tx.executeWithSigner(signer);
        // Receipt queries through the wallet aren't supported by every wallet; the
        // guardian's poller confirms execution from the mirror node either way.
        try {
          return (await response.getReceiptWithSigner(signer)).status.toString();
        } catch {
          return "SUBMITTED";
        }
      } catch (e) {
        setError(message(e));
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [accountId, approverAccountId],
  );

  return (
    <WalletContext.Provider
      value={{ ready, accountId, isApprover: accountId === approverAccountId, busy, error, connect, disconnect, approve }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function WalletButton() {
  const w = useWallet();
  if (!w.ready) {
    return (
      <span className="rounded-full border border-line bg-card px-3 py-1 text-muted" title={w.error ?? undefined}>
        {w.error ? "wallet unavailable" : "wallet loading…"}
      </span>
    );
  }
  if (!w.accountId) {
    return (
      <button type="button" onClick={() => void w.connect()} className="min-h-9 rounded-full bg-ink px-4 py-1 font-medium text-paper">
        Connect HashPack
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2 rounded-full border border-line bg-card py-1 pl-3 pr-1">
      <span className={`h-2 w-2 rounded-full ${w.isApprover ? "bg-allow" : "bg-escalate"}`} />
      <span className="font-mono">{w.accountId}</span>
      <span className="text-muted">{w.isApprover ? "approver" : "not the approver"}</span>
      <button type="button" onClick={() => void w.disconnect()} className="rounded-full px-2 text-muted hover:text-ink">
        ×
      </button>
    </span>
  );
}
