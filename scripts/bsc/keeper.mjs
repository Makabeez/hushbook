// Keeper: finishes every HushBook sale listed in the directory once its bidding ends (close, reveal the clearing
// price, deliver tokens and refunds). These steps are open to anyone, so the keeper has no special rights: it only
// pays gas. If it stops, anyone can still press the same buttons in the app.
//
//   node scripts/bsc/keeper.mjs           run forever (checks every minute)
//   node scripts/bsc/keeper.mjs --once    one pass, then exit
//
// It uses its own key, created on first run in ~/.config/hushbook-keeper.key. Fund that address with a little tBNB and
// nothing else. Needs `npm run compile` first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ethers } from "ethers";
import { DEPLOY_DIR, ROOT, artifact, provider, relayer } from "./common.mjs";

const EVERY_MS = 60_000;
const MAX_GAS = 16_000_000n; // allocate(5) uses about 5M
const LOW_BALANCE = ethers.parseEther("0.003");
const log = (...a) => console.log(new Date().toISOString(), ...a);

const keyFile = process.env.KEEPER_KEY_FILE ?? path.join(os.homedir(), ".config/hushbook-keeper.key");
if (!fs.existsSync(keyFile)) {
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, ethers.Wallet.createRandom().privateKey, { mode: 0o600 });
}
const p = provider();
const me = new ethers.Wallet(fs.readFileSync(keyFile, "utf8").trim(), p);
const abi = artifact("HushBookSale").abi;
const directory = new ethers.Contract(
  process.env.SALE_DIRECTORY ??
    JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, "SaleDirectory.json"), "utf8")).address,
  artifact("SaleDirectory").abi,
  p,
);

// Anyone can list any contract, so only spend gas on ones whose code is exactly HushBookSale (immutables aside).
const dbg = JSON.parse(
  fs.readFileSync(path.join(ROOT, "artifacts/contracts/HushBookSale.sol/HushBookSale.dbg.json"), "utf8"),
);
const build = JSON.parse(
  fs.readFileSync(path.join(ROOT, "artifacts/contracts/HushBookSale.sol", dbg.buildInfo), "utf8"),
);
const { object, immutableReferences } =
  build.output.contracts["contracts/HushBookSale.sol"].HushBookSale.evm.deployedBytecode;
const holes = Object.values(immutableReferences).flat();
const mask = (hex) => {
  const b = Buffer.from(hex.replace(/^0x/, ""), "hex");
  for (const { start, length } of holes) b.fill(0, start, start + length);
  return b;
};
const wanted = mask(object);
const genuine = new Map();
async function isGenuine(a) {
  if (!genuine.has(a)) {
    const code = await p.getCode(a);
    genuine.set(a, (code.length - 2) / 2 === wanted.length && mask(code).equals(wanted));
  }
  return genuine.get(a);
}

const finished = new Set();
const retryAt = new Map(); // sale -> time of next attempt after a failure
let inst;

async function act(sale, label, method, args) {
  const gas = await sale[method].estimateGas(...args);
  if (gas > MAX_GAS) throw new Error(`${label} would use ${gas} gas`);
  const tx = await sale[method](...args, { gasLimit: (gas * 12n) / 10n });
  const r = await tx.wait();
  log(`  ${label} ${tx.hash} gas ${r.gasUsed}`);
}

async function finish(address, now) {
  const sale = new ethers.Contract(address, abi, me);
  let phase = Number(await sale.phase());
  if (phase === 3) return finished.add(address);
  if (phase === 0) {
    if (now < Number(await sale.END_TIME())) return;
    if ((await sale.bidCount()) === 0n) return finished.add(address); // nothing to deliver
    log(`sale ${address} ended`);
    await act(sale, "close", "close", []);
    phase = 1;
  }
  if (phase === 1) {
    inst ??= await relayer();
    const r = await inst.publicDecrypt([await sale.clearingCountHandle()]);
    await act(sale, "settle", "settle", [Number(Object.values(r.clearValues)[0]), r.decryptionProof]);
  }
  while (Number(await sale.phase()) === 2) await act(sale, "allocate", "allocate", [5]);
  finished.add(address);
  log(`sale ${address} done, clearing price ${Number(await sale.clearingPrice()) / 1e6}`);
}

async function pass() {
  const balance = await p.getBalance(me.address);
  if (balance < LOW_BALANCE) log(`LOW BALANCE ${ethers.formatEther(balance)} tBNB, please fund ${me.address}`);
  const now = (await p.getBlock("latest")).timestamp;
  for (const a of await directory.latest(0, await directory.count())) {
    if (finished.has(a) || (retryAt.get(a) ?? 0) > Date.now()) continue;
    try {
      if (!(await isGenuine(a))) {
        log(`skipping ${a}: not a HushBook sale`);
        finished.add(a);
        continue;
      }
      await finish(a, now);
    } catch (e) {
      log(`  ${a}: ${(e.shortMessage ?? e.message ?? String(e)).slice(0, 160)}, will retry`);
      retryAt.set(a, Date.now() + 2 * EVERY_MS);
    }
  }
}

log(`keeper ${me.address}, directory ${directory.target}`);
for (;;) {
  try {
    await pass();
  } catch (e) {
    log(`pass failed: ${(e.shortMessage ?? e.message ?? String(e)).slice(0, 160)}`);
  }
  if (process.argv.includes("--once")) process.exit(0);
  await new Promise((r) => setTimeout(r, EVERY_MS));
}
