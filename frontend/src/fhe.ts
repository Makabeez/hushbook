import { createInstance, initSDK, type FhevmInstance } from "@zama-fhe/relayer-sdk/bundle";
import { Wallet as KeyWallet, type AbstractSigner } from "ethers";
import { CHAIN_ID, CUSDC, READ_RPC } from "./chain";

/** Zama on BNB Smart Chain testnet. Host contracts from Zama's BSC deployment; the gateway (chain 10901)
 *  and relayer are the ones Zama's Sepolia preset uses. Verified end to end on chain 97. */
const BscTestnetConfig = {
  aclContractAddress: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  kmsContractAddress: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  inputVerifierContractAddress: "0xDd378841F0125656b97818d9d371e1027Df4c424",
  verifyingContractAddressDecryption: "0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478",
  verifyingContractAddressInputVerification: "0x483b9dE06E4E4C7D35CCf5837A1668487406D955",
  chainId: CHAIN_ID,
  gatewayChainId: 10901,
  relayerUrl: "https://relayer.testnet.zama.org",
  network: READ_RPC,
};

let instance: Promise<FhevmInstance> | null = null;

export function fhe(): Promise<FhevmInstance> {
  instance ??= (async () => {
    await initSDK();
    return createInstance(BscTestnetConfig);
  })().catch((e) => {
    instance = null; // a failed init must not be cached forever
    throw e;
  });
  return instance;
}

/** Encrypt a bid (price step + quantity) for this sale and this bidder. */
export async function encryptBid(sale: string, bidder: string, step: number, qty: bigint) {
  const sdk = await fhe();
  const enc = await sdk.createEncryptedInput(sale, bidder).add8(step).add64(qty).encrypt();
  const hex = (b: Uint8Array) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return { step: hex(enc.handles[0]), qty: hex(enc.handles[1]), proof: hex(enc.inputProof) };
}

type DecryptSession = {
  publicKey: string;
  privateKey: string;
  signature: string;
  start: number;
  days: number;
  user: string;
  contracts: string[];
};

const key = (user: string, contracts: string[]) =>
  `hushbook:decrypt:${user.toLowerCase()}:${contracts.map((c) => c.toLowerCase()).sort().join(",")}`;

/** One signature (no gas) lets you read your own encrypted values in these contracts for a day. */
async function session(signer: AbstractSigner, contracts: string[]): Promise<DecryptSession> {
  const user = await signer.getAddress();
  const k = key(user, contracts);
  try {
    const cached = sessionStorage.getItem(k);
    if (cached) {
      const s = JSON.parse(cached) as DecryptSession;
      if (Date.now() / 1000 < s.start + s.days * 86400 - 600) return s;
    }
  } catch {
    /* storage unavailable: sign again */
  }
  const sdk = await fhe();
  const { publicKey, privateKey } = sdk.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const days = 1;
  const eip712 = sdk.createEIP712(publicKey, contracts, start, days);
  const signature = await signer.signTypedData(
    eip712.domain,
    { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
    eip712.message,
  );
  const s = { publicKey, privateKey, signature, start, days, user, contracts };
  try {
    sessionStorage.setItem(k, JSON.stringify(s));
  } catch {
    /* fine */
  }
  return s;
}

const ZERO = "0x" + "0".repeat(64);

/** Decrypt handles you are allowed to read. Returns a map handle -> value (uninitialised handles read as 0). */
export async function decrypt(
  signer: AbstractSigner,
  sale: string,
  token: string,
  pairs: { handle: string; contractAddress: string }[],
): Promise<Record<string, bigint>> {
  const out: Record<string, bigint> = {};
  const live = pairs.filter((p) => p.handle !== ZERO);
  for (const p of pairs) if (p.handle === ZERO) out[p.handle] = 0n;
  if (live.length === 0) return out;
  const contracts = [sale, token, CUSDC];
  const s = await session(signer, contracts);
  const sdk = await fhe();
  const clear = (await sdk.userDecrypt(
    live,
    s.privateKey,
    s.publicKey,
    s.signature.replace(/^0x/, ""),
    s.contracts,
    s.user,
    s.start,
    s.days,
  )) as Record<string, bigint | number | boolean>;
  for (const p of live) out[p.handle] = BigInt(clear[p.handle] as bigint | number);
  return out;
}

/** Public decryption of the clearing count, with the KMS proof the contract checks. */
export async function revealClearing(handle: string): Promise<{ count: number; proof: string }> {
  const sdk = await fhe();
  const { clearValues, decryptionProof } = await sdk.publicDecrypt([handle]);
  return { count: Number((clearValues as Record<string, bigint | number>)[handle]), proof: decryptionProof };
}

/** Really try to read somebody else's ciphertext, the two ways there are, with a fresh key. Returns the refusals.
 *  If a network error gets in the way it is thrown, never shown as a refusal. */
export async function snoop(handle: string, sale: string): Promise<{ publicTry: string; userTry: string }> {
  const sdk = await fhe();
  const refusal = async (attempt: () => Promise<unknown>) => {
    try {
      await attempt();
    } catch (e) {
      const m = (e as Error).message ?? "";
      const line = m.split("\n").find((l) => /not allowed|not authorized/i.test(l));
      if (line) return line.trim();
      throw e;
    }
    throw new Error("the value was readable, which should be impossible");
  };
  const publicTry = await refusal(() => sdk.publicDecrypt([handle]));
  const userTry = await refusal(async () => {
    const thief = KeyWallet.createRandom();
    const { publicKey, privateKey } = sdk.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const m = sdk.createEIP712(publicKey, [sale], start, 1);
    const sig = await thief.signTypedData(
      m.domain,
      { UserDecryptRequestVerification: [...m.types.UserDecryptRequestVerification] },
      m.message,
    );
    const pair = [{ handle, contractAddress: sale }];
    await sdk.userDecrypt(pair, privateKey, publicKey, sig.replace(/^0x/, ""), [sale], thief.address, start, 1);
  });
  return { publicTry, userTry };
}
