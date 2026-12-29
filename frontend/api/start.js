// Vercel function behind "Try it now, no wallet": gives a brand-new address a little testnet gas and 10,000 test cUSDC
// in one transaction (contracts/demo/QuickStart.sol). It pays from FAUCET_KEY, a throwaway testnet key set only in the
// Vercel project settings. Worst case, someone empties a wallet that holds nothing but free test tBNB.
import { Contract, JsonRpcProvider, Wallet, getAddress, parseEther } from "ethers";

const RPC = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-rpc.publicnode.com";
const QUICK_START = "0xF128A7394D8Ca4e0f2B5C89718ADec4a7f845F67";
const GAS_GIFT = parseEther("0.0004"); // about two sealed bids
const NEEDED = parseEther("0.0006"); // gift plus our own gas
const PER_HOUR = 40; // for everyone together, counted from the chain so it holds across server instances
const PER_IP = 4; // best effort, per server instance
const BLOCKS_PER_HOUR = 8000;

class SetupError extends Error {}

const seen = new Map(); // ip -> recent request times

function provider() {
  return new JsonRpcProvider(RPC, 97, { staticNetwork: true });
}
function faucet(p) {
  const raw = process.env.FAUCET_KEY?.trim();
  if (!raw) return null;
  // accept quotes, a missing 0x or a pasted NAME=value; anything without exactly one 32-byte hex key is a setup mistake
  const m = raw.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/);
  if (!m) throw new SetupError(`FAUCET_KEY is not a private key (${raw.length} characters, expected 66)`);
  return new Wallet(`0x${m[0]}`, p);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const p = provider();
    const w = faucet(p);
    if (req.method === "GET") {
      const ready = !!w && (await p.getBalance(w.address)) >= NEEDED;
      return res.status(200).json({ ready });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
    if (!w) return res.status(503).json({ error: "Free test wallets are not available right now." });

    let to;
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      to = getAddress(String(body?.address));
    } catch {
      return res.status(400).json({ error: "Send a valid address." });
    }

    const ip = String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "?").split(",")[0].trim();
    const now = Date.now();
    const mine = (seen.get(ip) ?? []).filter((t) => now - t < 3_600_000);
    if (mine.length >= PER_IP) return res.status(429).json({ error: "You already started a few. Try again in an hour." });

    const block = await p.getBlockNumber();
    const [balance, nonce, before, toNonce, toBalance] = await Promise.all([
      p.getBalance(w.address),
      p.getTransactionCount(w.address, "pending"),
      p.getTransactionCount(w.address, block - BLOCKS_PER_HOUR),
      p.getTransactionCount(to),
      p.getBalance(to),
    ]);
    if (toNonce > 0 || toBalance > 0n) return res.status(409).json({ error: "This address was already used." });
    if (nonce - before >= PER_HOUR)
      return res.status(429).json({ error: "Many people are trying it right now. Try again in a few minutes." });
    if (balance < NEEDED) return res.status(503).json({ error: "The free test wallets have run out for now." });

    seen.set(ip, [...mine, now]);
    if (seen.size > 5000) seen.clear();
    const c = new Contract(QUICK_START, ["function start(address to) payable"], w);
    for (let i = 0; ; i++) {
      try {
        const tx = await c.start(to, { value: GAS_GIFT, gasLimit: 700_000n, nonce: nonce + i });
        return res.status(200).json({ hash: tx.hash });
      } catch (e) {
        // two visitors at the same moment picked the same nonce: take the next one
        const clash = /nonce|replacement|already known/i.test(`${e?.code} ${e?.message}`);
        if (!clash || i >= 3) throw e;
      }
    }
  } catch (e) {
    console.error("start failed:", e?.shortMessage || e?.message || e);
    if (e instanceof SetupError) return res.status(503).json({ ready: false, error: e.message });
    return res.status(502).json({ error: "BNB testnet did not answer. Try again in a moment." });
  }
}
