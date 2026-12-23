// A sealed sale launched on OpenFour, end to end, on public BNB Smart Chain testnet, with real Zama FHE:
//   rail -> sealed bids -> settle -> unwrap proceeds -> create the OpenFour token and buy the whole sale ->
//   PancakeSwap pool -> winners swap confidential tokens for the real one -> check every number.
//
//   OPENFOUR_FORK=<fork-deployment.json> OPENFOUR_REG=<registration.json> node scripts/bsc/openfour.mjs
//
// The two JSON files come from OpenFour's own developer toolkit (see docs/openfour.md), which deploys a
// developer-owned copy of OpenFour. $OPENFOUR_SIGNER_KEY (or ~/.config/openfour-dev.key) is that copy's signer:
// a throwaway testnet key, never committed. Resumable: state is kept in deployments/bscTestnet/OpenFour.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ethers } from "ethers";
import {
  CUSDC,
  CUSDC_ABI,
  DEPLOY_DIR,
  USDC,
  USDC_ABI,
  artifact,
  provider,
  relayer,
  retry,
  send as rawSend,
  userDecrypt,
  wallet,
} from "./common.mjs";

const FILE = path.join(DEPLOY_DIR, "OpenFour.json");
const st = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : { txs: {} };
const save = () => fs.writeFileSync(FILE, JSON.stringify(st, null, 2) + "\n");
const send = async (label, tx) => {
  const r = await rawSend(label, tx);
  st.txs[label] = r.hash;
  save();
  return r;
};

const ONE = 10n ** 18n;
const S = { name: "Hush Meme", symbol: "HMEME", steps: 8, supply: 100_000n, base: 10_000n, step: 2_000n };
const MINUTES = Number(process.env.MINUTES ?? 12);
// [wallet index, price step, quantity]: clears at step 3 (0.016), where bidder 3 is only partly filled
const BIDS = [
  [1, 6, 45_000n],
  [2, 4, 35_000n],
  [3, 3, 50_000n],
];
const price = (s) => S.base + S.step * BigInt(s);

const p = provider();
const ops = wallet(0, p);
const inst = await relayer();
const clear1 = async (handle) => {
  const r = await retry("publicDecrypt", () => inst.publicDecrypt([handle]));
  return { value: BigInt(Object.values(r.clearValues)[0]), proof: r.decryptionProof };
};

// ---- 0. rail and sale
const saleCode = artifact("HushBookSale").bytecode;
if (!st.rail) {
  const fork = JSON.parse(fs.readFileSync(process.env.OPENFOUR_FORK, "utf8"));
  const reg = JSON.parse(fs.readFileSync(process.env.OPENFOUR_REG, "utf8"));
  // ask OpenFour what it will really charge on a buy (fee config can be global or per preset)
  const feeRouter = new ethers.Contract(
    fork.addresses.feeRouter,
    [
      "function previewDistribution(uint256 presetId, uint256 curveQuote, tuple(address recipient, uint16 bps)[] tradeFees, bool antiSniper, uint256 createBlock) view returns (uint256 totalFee, uint256 netQuote, uint256 antiSniperFee)",
    ],
    p,
  );
  const { totalFee } = await feeRouter.previewDistribution(reg.presetId, 10_000n * ONE, [], false, 0);
  const feeBps = Number(totalFee / ONE);
  if (totalFee % ONE !== 0n) throw new Error(`fee is not a whole number of bps: ${totalFee}`);
  Object.assign(st, { core: fork.addresses.core, registry: fork.addresses.registry, presetId: reg.presetId, feeBps });
  const a = artifact("OpenFourRail", "openfour");
  const c = await new ethers.ContractFactory(a.abi, a.bytecode, ops).deploy(
    st.core,
    CUSDC,
    st.presetId,
    feeBps,
    ethers.keccak256(saleCode),
  );
  await c.waitForDeployment();
  st.rail = await c.getAddress();
  st.txs.rail = c.deploymentTransaction().hash;
  save();
}
const rail = new ethers.Contract(st.rail, artifact("OpenFourRail", "openfour").abi, ops);
console.log(`rail ${st.rail}, OpenFour Core ${st.core}, preset ${st.presetId}, fee ${st.feeBps} bps`);
if (!st.sale) {
  const dir = JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, "SaleDirectory.json"), "utf8")).address;
  st.endTime = (await p.getBlock("latest")).timestamp + MINUTES * 60;
  await send(
    "createSale",
    rail.createSale(saleCode, S.name, S.symbol, S.steps, S.supply, S.base, S.step, st.endTime, dir),
  );
  st.sale = await rail.sale();
  st.launchToken = await rail.launchToken();
  save();
}
const sale = new ethers.Contract(st.sale, artifact("HushBookSale").abi, ops);
const lt = new ethers.Contract(st.launchToken, artifact("LaunchToken").abi, p);
console.log(`sale ${st.sale}, seller is the rail: ${(await sale.SELLER()) === st.rail}`);

// ---- 1. sealed bids
if ((await sale.phase()) === 0n) {
  for (const [i, step, qty] of BIDS) {
    const b = wallet(i, p);
    if ((await sale.bidsOf(b.address)).length > 0) continue;
    const pay = qty * price(step);
    await send(`bidder ${i} mint`, new ethers.Contract(USDC, USDC_ABI, b).mint(b.address, pay));
    await send(`bidder ${i} approve`, new ethers.Contract(USDC, USDC_ABI, b).approve(CUSDC, pay));
    const cusdc = new ethers.Contract(CUSDC, CUSDC_ABI, b);
    await send(`bidder ${i} wrap`, cusdc.wrap(b.address, pay));
    await send(`bidder ${i} setOperator`, cusdc.setOperator(st.sale, st.endTime + 30 * 86400));
    const e = await inst.createEncryptedInput(st.sale, b.address).add8(step).add64(qty).encrypt();
    const [h0, h1] = e.handles.map((h) => ethers.hexlify(h));
    await send(`bidder ${i} sealed bid`, sale.connect(b).bid(h0, h1, ethers.hexlify(e.inputProof)));
  }
  for (;;) {
    const left = st.endTime - (await p.getBlock("latest")).timestamp;
    if (left <= 0) break;
    console.log(`  bidding open for ${left}s more`);
    await new Promise((r) => setTimeout(r, Math.min(60, left + 3) * 1000));
  }
  await send("close", sale.close());
}
if ((await sale.phase()) === 1n) {
  const { value, proof } = await clear1(await sale.clearingCountHandle());
  await send("settle", sale.settle(Number(value), proof));
}
while ((await sale.phase()) === 2n) await send("allocate", sale.allocate(5));
const cp = await sale.clearingPrice();
console.log(`clearing price ${Number(cp) / 1e6}`);

// ---- 2. proceeds become plain dollars
const wrapper = new ethers.Contract(CUSDC, ["function unwrapAmount(bytes32) view returns (bytes32)"], p);
if ((await rail.unwrapId()) === ethers.ZeroHash) await send("collect", rail.collect());
if (!(await rail.collected())) {
  const { value, proof } = await clear1(await wrapper.unwrapAmount(await rail.unwrapId()));
  await send("finalizeCollect", rail.finalizeCollect(value, proof));
}
const sold = await rail.sold();
const raised = await rail.raised();
console.log(`sold ${sold}, raised ${Number(raised) / 1e6}`);

// ---- 3. OpenFour
const usdc = new ethers.Contract(USDC, ["function balanceOf(address) view returns (uint256)"], p);
if ((await rail.token()) === ethers.ZeroAddress) {
  const key =
    process.env.OPENFOUR_SIGNER_KEY ?? fs.readFileSync(path.join(os.homedir(), ".config/openfour-dev.key"), "utf8");
  const requestId = BigInt(Date.now());
  const valid = BigInt((await p.getBlock("latest")).timestamp + 1800);
  const uri = "https://hushbook.vercel.app";
  const args = await rail.createArgs(requestId, valid, 0n, uri);
  const digest = ethers.solidityPackedKeccak256(
    ["string", "uint256", "address", "bytes32"],
    ["createOpenFourToken", 97n, st.rail, ethers.keccak256(args)],
  );
  const sig = await new ethers.Wallet(key.trim()).signMessage(ethers.getBytes(digest));
  await rail.launch.staticCall(requestId, valid, uri, sig);
  await send("launch", rail.launch(requestId, valid, uri, sig));
}
st.token = await rail.token();
save();
const token = new ethers.Contract(
  st.token,
  ["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)"],
  p,
);
console.log(`OpenFour token ${st.token}`);

// ---- 4. winners swap
const want = {};
let left = S.supply;
for (const [i, , qty] of [...BIDS].sort((a, b) => b[1] - a[1])) {
  want[i] = qty < left ? qty : left;
  left -= want[i];
}
st.swaps ??= {};
// the chain is the record: pick up swaps already requested, even if an earlier run died before noting them
for (let id = 0; id < Number(await rail.swapCount()); id++) {
  const { holder } = await rail.swaps(id);
  const mine = BIDS.find(([i]) => wallet(i, p).address === holder);
  if (mine) st.swaps[mine[0]] ??= id;
}
for (const [i] of BIDS) {
  const b = wallet(i, p);
  if (st.swaps[i] === undefined) {
    const h = await lt.confidentialBalanceOf(b.address);
    const v = await retry("userDecrypt", () => userDecrypt(inst, b, [{ handle: h, contractAddress: st.launchToken }]));
    if (BigInt(v[h]) !== want[i]) throw new Error(`bidder ${i} won ${v[h]}, expected ${want[i]}`);
    await send(`bidder ${i} approve swap`, lt.connect(b).setOperator(st.rail, st.endTime + 30 * 86400));
    const e = await inst.createEncryptedInput(st.rail, b.address).add64(want[i]).encrypt();
    const id = await rail.swapCount();
    await send(
      `bidder ${i} requestSwap`,
      rail.connect(b).requestSwap(ethers.hexlify(e.handles[0]), ethers.hexlify(e.inputProof)),
    );
    st.swaps[i] = Number(id);
    save();
  }
  const s = await rail.swaps(st.swaps[i]);
  if (!s.done) {
    const { value, proof } = await clear1(s.amount);
    await send(`bidder ${i} finalizeSwap`, rail.finalizeSwap(st.swaps[i], value, proof));
  }
}

// ---- 5. check everything
const checks = [];
const check = (what, ok, detail = "") => {
  checks.push(ok);
  console.log(`${ok ? "OK  " : "FAIL"} ${what} ${detail}`);
};
check("clearing price", cp === price(3), `${Number(cp) / 1e6}`);
check("sold the full supply", sold === S.supply);
check("raised = sold x price", raised === sold * cp, `${Number(raised) / 1e6} USDC`);
for (const [i] of BIDS) {
  const bal = await token.balanceOf(wallet(i, p).address);
  check(`bidder ${i} holds what they won`, bal === want[i] * ONE, `${bal / ONE}`);
}
check("rail holds no tokens", (await token.balanceOf(st.rail)) === 0n);
const dust = await usdc.balanceOf(st.rail);
check("rounding left in rail < 0.1%", dust * 1000n < raised, `${Number(dust) / 1e6} USDC`);
const factory = new ethers.Contract(
  "0x6725F303b657a9451d8BA641348b6761A6CC7a17", // PancakeSwap V2 factory, BSC testnet
  ["function getPair(address,address) view returns (address)"],
  p,
);
st.pair = await factory.getPair(st.token, USDC);
save();
const pq = await usdc.balanceOf(st.pair);
const pt = await token.balanceOf(st.pair);
const pool = pt === 0n ? 0 : Number(pq * ONE) / Number(pt) / 1e6;
check("pool opened at the clearing price", Math.abs(pool / (Number(cp) / 1e6) - 1) < 0.001, `${pool} in ${st.pair}`);
const pair = new ethers.Contract(
  st.pair,
  ["function balanceOf(address) view returns (uint256)", "function totalSupply() view returns (uint256)"],
  p,
);
const burned =
  (await pair.balanceOf("0x000000000000000000000000000000000000dEaD")) + (await pair.balanceOf(ethers.ZeroAddress));
check("pool liquidity is burned", burned === (await pair.totalSupply()) && burned > 0n);
console.log(checks.every(Boolean) ? "\nOPENFOUR RUN PASSED on BNB Smart Chain testnet" : "\nOPENFOUR RUN FAILED");
process.exit(checks.every(Boolean) ? 0 : 1);
