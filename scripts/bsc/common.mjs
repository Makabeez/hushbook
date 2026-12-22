// Shared helpers for BNB Smart Chain testnet (chain 97) scripts.
// Zama's Hardhat plugin only targets its own networks, so these scripts use ethers + Zama's relayer SDK directly.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const RPC = process.env.BSC_TESTNET_RPC_URL ?? "https://bsc-testnet-rpc.publicnode.com";
export const CHAIN_ID = 97;

/** Zama confidential USDC mock on BSC testnet (ERC-7984 wrapper of USDCMock, 1:1, 6 decimals). */
export const CUSDC = "0xbD875FBC6048461f703691793049Da082CeF9e78";
/** Its underlying ERC-20 mock, mintable by anyone (test only). */
export const USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";

/** Relayer SDK config for chain 97. Host contracts from Zama's BSC testnet deployment;
 *  the gateway (chain 10901) and relayer are the same ones Zama's Sepolia preset uses. */
export const BscTestnetConfig = {
  aclContractAddress: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36",
  kmsContractAddress: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  inputVerifierContractAddress: "0xDd378841F0125656b97818d9d371e1027Df4c424",
  verifyingContractAddressDecryption: "0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478",
  verifyingContractAddressInputVerification: "0x483b9dE06E4E4C7D35CCf5837A1668487406D955",
  chainId: CHAIN_ID,
  gatewayChainId: 10901,
  relayerUrl: "https://relayer.testnet.zama.org",
  network: RPC,
};

export const USDC_ABI = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
];
export const CUSDC_ABI = [
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
];

export function provider() {
  return new ethers.JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
}

/** Mnemonic from $MNEMONIC, else from Hardhat's vars store (outside the repo). Never committed. */
function mnemonic() {
  if (process.env.MNEMONIC) return process.env.MNEMONIC;
  const f = path.join(os.homedir(), ".config/hardhat-nodejs/vars.json");
  const v = JSON.parse(fs.readFileSync(f, "utf8")).vars?.MNEMONIC?.value;
  if (!v) throw new Error("No MNEMONIC: set $MNEMONIC or `npx hardhat vars set MNEMONIC`");
  return v;
}

export function wallet(index, p = provider()) {
  const m = ethers.Mnemonic.fromPhrase(mnemonic());
  return ethers.HDNodeWallet.fromMnemonic(m, `m/44'/60'/0'/0/${index}`).connect(p);
}

export function artifact(name, sub = "") {
  const f = path.join(ROOT, "artifacts/contracts", sub, `${name}.sol`, `${name}.json`);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

export const DEPLOY_DIR = path.join(ROOT, "deployments/bscTestnet");

export function saveDeployment(tag, data) {
  fs.mkdirSync(DEPLOY_DIR, { recursive: true });
  const f = path.join(DEPLOY_DIR, `HushBookSale_${tag}.json`);
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + "\n");
  return f;
}

export function loadDeployment(tag) {
  return JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, `HushBookSale_${tag}.json`), "utf8"));
}

export async function relayer() {
  const { createInstance } = await import("@zama-fhe/relayer-sdk/node");
  return createInstance(BscTestnetConfig);
}

/** Send a tx and wait; throws with the revert reason if it fails. */
export async function send(label, txPromise) {
  const tx = await txPromise;
  const r = await tx.wait();
  if (r.status !== 1) throw new Error(`${label} reverted: ${tx.hash}`);
  console.log(`  ${label.padEnd(34)} ${tx.hash}  gas ${r.gasUsed}`);
  return r;
}

/** Retry an async call (relayer can lag the chain by a few blocks). */
export async function retry(label, fn, tries = 20, delayMs = 6000) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      console.log(`  ${label}: not ready (${(e.shortMessage || e.message || "").slice(0, 80)}), retry ${i}/${tries}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/** Decrypt handles the user is allowed to see (EIP-712 signed request to the KMS). */
export async function userDecrypt(inst, signer, pairs) {
  const kp = inst.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const days = 1;
  const contracts = [...new Set(pairs.map((p) => p.contractAddress))];
  const eip = inst.createEIP712(kp.publicKey, contracts, start, days);
  const sig = await signer.signTypedData(
    eip.domain,
    { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification },
    eip.message,
  );
  return inst.userDecrypt(
    pairs,
    kp.privateKey,
    kp.publicKey,
    sig.replace("0x", ""),
    contracts,
    signer.address,
    start,
    days,
  );
}
