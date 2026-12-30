// Stress test on public BSC testnet: many wallets of our own bid in one sale, clearly named "Stress Test". The result
// is predicted first with ordinary arithmetic, then compared with what the encrypted auction really did.
// These are test wallets, not users.
//   node scripts/bsc/stress.mjs [bidders=25] [minutes=10] [seed=7]
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import {
  CUSDC,
  CUSDC_ABI,
  DEPLOY_DIR,
  artifact,
  provider,
  relayer,
  retry,
  send,
  userDecrypt,
  wallet,
} from "./common.mjs";

const N = Number(process.argv[2] ?? 25);
const MINUTES = Number(process.argv[3] ?? 10);
let seed = Number(process.argv[4] ?? 7);
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

const STEPS = 8;
const SUPPLY = 100_000;
const BASE = 100_000;
const STEP = 20_000;
const FUNDS = 10_000_000_000; // what QuickStart gives: 10,000 cUSDC
const price = (s) => BASE + STEP * s;
const FIRST = 10; // wallet indexes FIRST .. FIRST + N - 1

// ---- the bids, and what should happen
const bids = Array.from({ length: N }, (_, i) => {
  const cheat = i % 12 === 5; // bids for more than it can pay (needs a price above the lowest)
  const step = Math.max(Math.floor(rnd() * STEPS), cheat ? 1 : 0);
  const qty = cheat ? SUPPLY : 1000 + Math.floor(rnd() * 11_000);
  return { i: FIRST + i, step, qty, cheat, counts: qty * price(step) <= FUNDS };
});

/** Expected outcome in plain numbers, for bids in the order they landed. */
function model(order) {
  const demand = (s) => order.filter((b) => b.counts && b.step >= s).reduce((t, b) => t + b.qty, 0);
  let clear = 0;
  for (let s = STEPS - 1; s >= 0; s--)
    if (demand(s) >= SUPPLY) {
      clear = s;
      break;
    }
  let left = SUPPLY - demand(clear + 1);
  const won = new Map();
  for (const b of order) {
    let w = 0;
    if (b.counts && b.step > clear) w = b.qty;
    else if (b.counts && b.step === clear) {
      w = Math.min(b.qty, left);
      left -= w;
    }
    won.set(b.i, w);
  }
  return { clear, won };
}

const p = provider();
const ops = wallet(0, p);
const payer = wallet(3, p);
const saleArt = artifact("HushBookSale");
const demo = JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, "Demo.json"), "utf8"));
const dir = JSON.parse(fs.readFileSync(path.join(DEPLOY_DIR, "SaleDirectory.json"), "utf8")).address;
const inst = await relayer();

// ---- fund every bidder, all at once
const quick = new ethers.Contract(demo.quickStart, artifact("QuickStart", "demo").abi, payer);
let nonce = await payer.getNonce();
const fund = [];
for (const b of bids) {
  const a = wallet(b.i, p).address;
  if ((await p.getTransactionCount(a)) > 0) throw new Error(`wallet ${b.i} was used before`);
  fund.push(await quick.start(a, { value: ethers.parseEther("0.00023"), gasLimit: 700_000n, nonce: nonce++ }));
}
for (const t of fund) if ((await t.wait()).status !== 1) throw new Error("funding failed");
console.log(`funded ${N} wallets`);

// ---- the sale
const end = (await p.getBlock("latest")).timestamp + Math.round(MINUTES * 60);
const c = await new ethers.ContractFactory(saleArt.abi, saleArt.bytecode, ops).deploy(
  CUSDC,
  "Stress Test",
  "STRESS",
  STEPS,
  SUPPLY,
  BASE,
  STEP,
  end,
);
await c.waitForDeployment();
const address = await c.getAddress();
const sale = new ethers.Contract(address, saleArt.abi, p);
await send("list", new ethers.Contract(dir, artifact("SaleDirectory").abi, ops).list(address));
console.log(`sale ${address}, ${MINUTES} minutes`);

// ---- everybody bids
const t0 = Date.now();
await Promise.all(
  bids.map(async (b) => {
    const w = wallet(b.i, p);
    await (await new ethers.Contract(CUSDC, CUSDC_ABI, w).setOperator(address, end + 30 * 86400)).wait();
  }),
);
const gas = [];
const sent = [];
for (const b of bids) {
  const w = wallet(b.i, p);
  const e = await inst.createEncryptedInput(address, w.address).add8(b.step).add64(b.qty).encrypt();
  const [h0, h1] = e.handles.map((h) => ethers.hexlify(h));
  sent.push(
    sale
      .connect(w)
      .bid(h0, h1, ethers.hexlify(e.inputProof))
      .then((t) => t.wait())
      .then((r) => gas.push(Number(r.gasUsed))),
  );
}
await Promise.all(sent);
console.log(`${await sale.bidCount()} sealed bids in ${Math.round((Date.now() - t0) / 1000)}s`);

const byAddress = new Map(bids.map((b) => [wallet(b.i, p).address, b]));
const order = [];
const handles = [];
for (let k = 0; k < N; k++) {
  const h = await sale.bidHandles(k);
  order.push(byAddress.get(h[0]));
  handles.push(h[1], h[2]);
}
const want = model(order);

// ---- wait for the keeper to finish the sale; do it ourselves only if it does not
for (;;) {
  const left = end - (await p.getBlock("latest")).timestamp;
  if (left <= 0) break;
  await new Promise((r) => setTimeout(r, Math.min(30, left + 2) * 1000));
}
let by = "the keeper";
for (let k = 0; k < 30 && (await sale.phase()) !== 3n; k++) await new Promise((r) => setTimeout(r, 10_000));
if ((await sale.phase()) !== 3n) {
  by = "this script";
  const s = sale.connect(ops);
  if ((await sale.phase()) === 0n) await send("close", s.close());
  if ((await sale.phase()) === 1n) {
    const r = await retry("publicDecrypt", async () => inst.publicDecrypt([await sale.clearingCountHandle()]));
    await send("settle", s.settle(Number(Object.values(r.clearValues)[0]), r.decryptionProof));
  }
  while ((await sale.phase()) === 2n) await send("allocate", s.allocate(5));
}

// ---- compare
let bad = 0;
const check = (what, got, expected) => {
  const ok = String(got) === String(expected);
  if (!ok) bad++;
  console.log(`${ok ? "OK  " : "FAIL"} ${what}: ${got}${ok ? "" : `, expected ${expected}`}`);
};
const cp = Number(await sale.clearingPrice());
check("clearing price", cp / 1e6, price(want.clear) / 1e6);
const token = await sale.TOKEN();
const lt = new ethers.Contract(token, artifact("LaunchToken").abi, p);
const cusdc = new ethers.Contract(CUSDC, CUSDC_ABI, p);
let exact = 0;
let total = 0;
for (const b of order) {
  const w = wallet(b.i, p);
  const [ht, hc] = [await lt.confidentialBalanceOf(w.address), await cusdc.confidentialBalanceOf(w.address)];
  const v = await retry("userDecrypt", () =>
    userDecrypt(inst, w, [
      { handle: ht, contractAddress: token },
      { handle: hc, contractAddress: CUSDC },
    ]),
  );
  const won = want.won.get(b.i);
  total += Number(v[ht]);
  if (Number(v[ht]) === won && Number(v[hc]) === FUNDS - won * cp) exact++;
  else console.log(`FAIL wallet ${b.i}: ${v[ht]} tokens, ${v[hc]} cUSDC, expected ${won}, ${FUNDS - won * cp}`);
}
check("wallets with exactly the right tokens and refund", exact, N);
check("tokens sold", total, SUPPLY);
let refused = 0;
for (const h of handles) {
  try {
    await inst.publicDecrypt([h]);
  } catch (e) {
    if (/not allowed/i.test(e.message)) refused++;
  }
}
check("attempts to read a sealed price or size, refused", refused, handles.length);
const winners = [...want.won.values()].filter((w) => w > 0).length;
const out = {
  note: "Our own test wallets, not users",
  sale: address,
  bidders: N,
  winners,
  overbidders: bids.filter((b) => !b.counts).length,
  clearingPrice: cp / 1e6,
  bidGas: { min: Math.min(...gas), max: Math.max(...gas) },
  settledBy: by,
  passed: bad === 0,
};
fs.writeFileSync(path.join(DEPLOY_DIR, "Stress.json"), JSON.stringify(out, null, 2) + "\n");
console.log(out, bad === 0 ? "STRESS TEST PASSED" : "STRESS TEST FAILED");
process.exit(bad === 0 ? 0 : 1);
