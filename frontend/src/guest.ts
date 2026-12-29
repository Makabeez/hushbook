import { Wallet as KeyWallet } from "ethers";
import { readProvider, type Wallet } from "./chain";

/** "Try it now, no wallet": a throwaway testnet key made in this browser and kept only here. */
const KEY = "hushbook:guest";

const wrap = (k: KeyWallet): Wallet => ({ signer: k.connect(readProvider), address: k.address, guest: true });

export function savedGuest(): Wallet | null {
  try {
    const k = localStorage.getItem(KEY);
    return k ? wrap(new KeyWallet(k)) : null;
  } catch {
    return null;
  }
}

export function forgetGuest() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing saved */
  }
}

export async function guestReady(): Promise<boolean> {
  try {
    const r = await fetch("/api/start");
    return r.ok && ((await r.json()) as { ready?: boolean }).ready === true;
  } catch {
    return false;
  }
}

/** Make a key, have the server send it gas and 10,000 test cUSDC, and wait until both arrived. */
export async function startGuest(): Promise<Wallet> {
  const k = new KeyWallet(KeyWallet.createRandom().privateKey);
  const r = await fetch("/api/start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: k.address }),
  });
  const out = (await r.json().catch(() => ({}))) as { hash?: string; error?: string };
  if (!r.ok || !out.hash) throw new Error(out.error || "Could not start a test wallet. Try again in a moment.");
  const rc = await readProvider.waitForTransaction(out.hash, 1, 60_000);
  if (rc?.status !== 1) throw new Error("Your test wallet was not funded. Try again in a moment.");
  try {
    localStorage.setItem(KEY, k.privateKey);
  } catch {
    /* private mode: it lives until the tab closes */
  }
  return wrap(k);
}
