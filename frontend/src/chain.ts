import {
  BrowserProvider,
  Contract,
  ContractFactory,
  JsonRpcProvider,
  type AbstractSigner,
  type Eip1193Provider,
  type TransactionReceipt,
  type TransactionResponse,
} from "ethers";
import saleArt from "./abi/HushBookSale.json";
import tokenArt from "./abi/LaunchToken.json";
import dirArt from "./abi/SaleDirectory.json";

export const CHAIN_ID = 97;
export const CHAIN_HEX = "0x61";
export const EXPLORER = "https://testnet.bscscan.com";

/** All reads go through this RPC, never through the wallet (wallet RPCs throttle and return opaque errors). */
export const READ_RPC =
  (import.meta.env.VITE_BSC_TESTNET_RPC as string | undefined) || "https://bsc-testnet-rpc.publicnode.com";
export const readProvider = new JsonRpcProvider(READ_RPC, CHAIN_ID, { staticNetwork: true, pollingInterval: 1000 });

/** Zama's confidential USDC mock on BSC testnet (ERC-7984, wraps USDCMock 1:1, 6 decimals). */
export const CUSDC = "0xbD875FBC6048461f703691793049Da082CeF9e78";
export const USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
export const DIRECTORY =
  (import.meta.env.VITE_DIRECTORY as string | undefined) || "0x8E6aA22759804DaBa5a581C137FBDD42cf5f5fAC";
/** Sales listed by this seller are the project's own (shown first). */
export const OFFICIAL_SELLER = "0xd96280D12F35f88a216daC4be12405fE310dcAa9";

/** An unprotected sale with plain-text bids, only for the "Be the bot" comparison (contracts/demo/OpenSale.sol). */
export const OPEN_SALE = "0xBF39b2Fa23083cF8700F42c20220dda2FA733D09";
export const openSaleAbi = [
  "function bidCount() view returns (uint256)",
  "function bids(uint256) view returns (address bidder, uint64 price, uint64 quantity)",
];

export const saleAbi = saleArt.abi;
export const saleBytecode = saleArt.bytecode as string;
export const tokenAbi = tokenArt.abi;
export const dirAbi = dirArt.abi;
export const cusdcAbi = [
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
];
export const usdcAbi = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
];

export const Phase = { Bidding: 0, Closing: 1, Allocating: 2, Done: 3 } as const;

export type SaleInfo = {
  address: string;
  token: string;
  seller: string;
  steps: number;
  supply: bigint;
  basePrice: bigint;
  stepSize: bigint;
  endTime: number;
  phase: number;
  bidCount: number;
  allocatedCount: number;
  clearingStep: number;
  clearingPrice: bigint;
  tokenName: string;
  tokenSymbol: string;
};

export function priceAt(s: SaleInfo, step: number): bigint {
  return s.basePrice + s.stepSize * BigInt(step);
}

export async function loadSale(address: string): Promise<SaleInfo> {
  const c = new Contract(address, saleAbi, readProvider);
  const [token, seller, steps, supply, basePrice, stepSize, endTime, phase, bidCount, allocatedCount, cs, cp] =
    await Promise.all([
      c.TOKEN(),
      c.SELLER(),
      c.STEPS(),
      c.SUPPLY(),
      c.BASE_PRICE(),
      c.STEP_SIZE(),
      c.END_TIME(),
      c.phase(),
      c.bidCount(),
      c.allocatedCount(),
      c.clearingStep(),
      c.clearingPrice(),
    ]);
  const t = new Contract(token, tokenAbi, readProvider);
  const [tokenName, tokenSymbol, minter, payment] = await Promise.all([t.name(), t.symbol(), t.MINTER(), c.PAYMENT()]);
  // a listed sale must really be a HushBook sale paid in cUSDC with its own token
  if (String(minter).toLowerCase() !== address.toLowerCase() || String(payment).toLowerCase() !== CUSDC.toLowerCase())
    throw new Error("This address is not a HushBook sale paid in cUSDC.");
  return {
    address,
    token,
    seller,
    steps: Number(steps),
    supply,
    basePrice,
    stepSize,
    endTime: Number(endTime),
    phase: Number(phase),
    bidCount: Number(bidCount),
    allocatedCount: Number(allocatedCount),
    clearingStep: Number(cs),
    clearingPrice: cp,
    tokenName,
    tokenSymbol,
  };
}

export type PublicBid = { index: number; bidder: string; step: string; qty: string; paid: string; allocation: string; refund: string };

/** What everyone can see of each bid: the bidder and opaque ciphertext handles. Newest first. */
export async function loadBids(address: string, count: number, max = 40): Promise<PublicBid[]> {
  const c = new Contract(address, saleAbi, readProvider);
  const idx = Array.from({ length: Math.min(count, max) }, (_, i) => count - 1 - i);
  const rows = await Promise.all(idx.map((i) => c.bidHandles(i)));
  return rows.map((r, k) => ({
    index: idx[k],
    bidder: String(r[0]),
    step: String(r[1]),
    qty: String(r[2]),
    paid: String(r[3]),
    allocation: String(r[4]),
    refund: String(r[5]),
  }));
}

export async function listSales(n = 12): Promise<string[]> {
  const d = new Contract(DIRECTORY, dirAbi, readProvider);
  return (await d.latest(0, n)).map(String);
}

export async function chainNow(): Promise<number> {
  return (await readProvider.getBlock("latest"))!.timestamp;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider & {
      on?: (event: string, cb: (...a: unknown[]) => void) => void;
      removeListener?: (event: string, cb: (...a: unknown[]) => void) => void;
    };
  }
}

/** `guest` marks the throwaway test wallet made in this browser (see guest.ts). */
export type Wallet = { signer: AbstractSigner; address: string; guest?: boolean };

export async function connectWallet(): Promise<Wallet> {
  if (!window.ethereum) throw new Error("No browser wallet found. Install MetaMask or Rabby, then reload.");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  await ensureChain();
  const signer = await new BrowserProvider(window.ethereum).getSigner();
  return { signer, address: await signer.getAddress() };
}

async function ensureChain() {
  const eth = window.ethereum!;
  if (Number(await eth.request({ method: "eth_chainId" })) === CHAIN_ID) return;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch {
    try {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN_HEX,
            chainName: "BNB Smart Chain Testnet",
            nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
            rpcUrls: [READ_RPC],
            blockExplorerUrls: [EXPLORER],
          },
        ],
      });
    } catch {
      throw new Error("HushBook runs on BNB Smart Chain Testnet. Switch your wallet to it and try again.");
    }
  }
}

/** Send through the wallet, wait through the read RPC. Throws a readable error if the tx reverts. */
export async function sendTx(p: Promise<TransactionResponse>): Promise<TransactionReceipt> {
  const tx = await p;
  const r = await readProvider.waitForTransaction(tx.hash, 1, 180_000);
  if (!r) throw new Error(`Transaction not confirmed after 3 minutes: ${tx.hash}`);
  if (r.status !== 1) throw new Error(`Transaction failed: ${EXPLORER}/tx/${tx.hash}`);
  return r;
}

export const sale = (address: string, w: Wallet) => new Contract(address, saleAbi, w.signer);
export const cusdc = (w: Wallet) => new Contract(CUSDC, cusdcAbi, w.signer);
export const usdc = (w: Wallet) => new Contract(USDC, usdcAbi, w.signer);
export const directory = (w: Wallet) => new Contract(DIRECTORY, dirAbi, w.signer);
export const cusdcRead = new Contract(CUSDC, cusdcAbi, readProvider);

export async function deploySale(
  w: Wallet,
  p: { name: string; symbol: string; steps: number; supply: bigint; basePrice: bigint; stepSize: bigint; minutes: number },
): Promise<string> {
  const end = BigInt((await chainNow()) + Math.round(p.minutes * 60));
  const f = new ContractFactory(saleAbi, saleBytecode, w.signer);
  const c = await f.deploy(CUSDC, p.name, p.symbol, p.steps, p.supply, p.basePrice, p.stepSize, end);
  const tx = c.deploymentTransaction()!;
  await sendTx(Promise.resolve(tx));
  const address = await c.getAddress();
  await sendTx(directory(w).list(address));
  return address;
}

/** Format a 6-decimal cUSDC amount. */
export function usd(v: bigint, digits = 2): string {
  const n = Number(v) / 1e6;
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 6) });
}
export const fmt = (v: bigint | number) => Number(v).toLocaleString("en-US");
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
