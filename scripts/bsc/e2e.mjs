// End-to-end run of a HushBook sale on BNB Smart Chain testnet, with real Zama FHE:
// fund bidders with test cUSDC, place encrypted bids, wait for the deadline, close, decrypt the clearing count
// through Zama's relayer + KMS, settle, allocate, withdraw proceeds, then decrypt every balance and check it
// against a plain-text calculation.
//   node scripts/bsc/e2e.mjs <tag>        (resumable: re-run picks up from the sale's current phase)
import { ethers } from "ethers";
import {
  CUSDC,
  CUSDC_ABI,
  USDC,
  USDC_ABI,
  artifact,
  loadDeployment,
  provider,
  relayer,
  retry,
  send,
  userDecrypt,
  wallet,
} from "./common.mjs";

const tag = process.argv[2] ?? "e2e";
const d = loadDeployment(tag);
const p = provider();
const seller = wallet(0, p);
const sale = new ethers.Contract(d.address, artifact("HushBookSale").abi, seller);
const price = (s) => BigInt(d.basePrice) + BigInt(d.stepSize) * BigInt(s);

// demo bids: [wallet index, price step, quantity]
const BIDS = [
  [1, 6, 400_000n],
  [2, 4, 500_000n],
  [3, 2, 300_000n],
];
const EXTRA = 1_000_000_000n; // 1,000 cUSDC on top of each deposit, to show the leftover is untouched

console.log(`sale ${d.address} (ends ${d.endTimeISO})`);
const inst = await relayer();

// ---- 1. bids
if ((await sale.phase()) === 0n) {
  for (const [i, step, qty] of BIDS) {
    const b = wallet(i, p);
    if ((await sale.bidsOf(b.address)).length > 0) {
      console.log(`bidder ${i} already bid`);
      continue;
    }
    const fund = qty * price(step) + EXTRA;
    console.log(`bidder ${i} ${b.address}: step ${step} (${Number(price(step)) / 1e6} cUSDC) x ${qty} HUSH`);
    const usdc = new ethers.Contract(USDC, USDC_ABI, b);
    const cusdc = new ethers.Contract(CUSDC, CUSDC_ABI, b);
    await send("mint test USDC", usdc.mint(b.address, fund));
    await send("approve wrapper", usdc.approve(CUSDC, fund));
    await send("wrap into cUSDC", cusdc.wrap(b.address, fund));
    await send("setOperator(sale)", cusdc.setOperator(d.address, d.endTime + 30 * 86400));
    const enc = await inst.createEncryptedInput(d.address, b.address).add8(step).add64(qty).encrypt();
    await send(
      "bid (encrypted)",
      sale
        .connect(b)
        .bid(ethers.hexlify(enc.handles[0]), ethers.hexlify(enc.handles[1]), ethers.hexlify(enc.inputProof)),
    );
  }
  console.log(`bids on chain: ${await sale.bidCount()}`);
}

// ---- 2. wait for the deadline, close
if ((await sale.phase()) === 0n) {
  for (;;) {
    const now = (await p.getBlock("latest")).timestamp;
    if (now >= d.endTime) break;
    console.log(`  waiting for deadline: ${d.endTime - now}s`);
    await new Promise((r) => setTimeout(r, Math.min(60, d.endTime - now + 3) * 1000));
  }
  await send("close", sale.close());
}

// ---- 3. public decryption of the clearing count, settle
if ((await sale.phase()) === 1n) {
  const handle = await sale.clearingCountHandle();
  const res = await retry("publicDecrypt", () => inst.publicDecrypt([handle]));
  const count = Number(Object.values(res.clearValues)[0]);
  console.log(`  clearing count decrypted by Zama KMS: ${count}`);
  await send("settle (KMS proof checked)", sale.settle(count, res.decryptionProof));
}
console.log(`clearing step ${await sale.clearingStep()}, price ${Number(await sale.clearingPrice()) / 1e6} cUSDC`);

// ---- 4. allocate, proceeds
while ((await sale.phase()) === 2n) await send("allocate(5)", sale.allocate(5));
try {
  await send("withdrawProceeds", sale.withdrawProceeds());
} catch (e) {
  console.log(`  withdrawProceeds skipped (${(e.shortMessage || e.message).slice(0, 60)})`);
}

// ---- 5. verify every balance against a plain-text calculation
const supply = BigInt(d.supply);
let count = 0;
for (let s = 0; s < d.steps; s++) if (BIDS.filter((b) => b[1] >= s).reduce((a, b) => a + b[2], 0n) >= supply) count++;
const clearing = count === 0 ? 0 : count - 1;
const cp = price(clearing);
let remaining = supply - BIDS.filter((b) => b[1] > clearing).reduce((a, b) => a + b[2], 0n);
const cusdcRead = new ethers.Contract(CUSDC, CUSDC_ABI, p);
const token = new ethers.Contract(d.token, artifact("LaunchToken").abi, p);
let ok = Number(await sale.clearingStep()) === clearing;
let sold = 0n;
for (const [i, step, qty] of BIDS) {
  let alloc = 0n;
  if (step > clearing) alloc = qty;
  else if (step === clearing) {
    alloc = qty < remaining ? qty : remaining;
    remaining -= alloc;
  }
  sold += alloc;
  const b = wallet(i, p);
  const hTok = await token.confidentialBalanceOf(b.address);
  const hCash = await cusdcRead.confidentialBalanceOf(b.address);
  const clear = await retry("userDecrypt", () =>
    userDecrypt(inst, b, [
      { handle: hTok, contractAddress: d.token },
      { handle: hCash, contractAddress: CUSDC },
    ]),
  );
  const gotTok = BigInt(clear[hTok]);
  const gotCash = BigInt(clear[hCash]);
  const wantCash = qty * price(step) + EXTRA - alloc * cp;
  const pass = gotTok === alloc && gotCash === wantCash;
  ok &&= pass;
  console.log(
    `bidder ${i}: HUSH ${gotTok} (expected ${alloc}), cUSDC ${Number(gotCash) / 1e6} (expected ${Number(wantCash) / 1e6}) ${pass ? "OK" : "MISMATCH"}`,
  );
}
const hProceeds = await cusdcRead.confidentialBalanceOf(seller.address);
const proceeds = BigInt(
  (await retry("userDecrypt", () => userDecrypt(inst, seller, [{ handle: hProceeds, contractAddress: CUSDC }])))[
    hProceeds
  ],
);
const passP = proceeds === sold * cp;
ok &&= passP;
console.log(
  `seller proceeds ${Number(proceeds) / 1e6} cUSDC (expected ${Number(sold * cp) / 1e6}) ${passP ? "OK" : "MISMATCH"}`,
);
console.log(ok ? "\nE2E PASSED on BNB Smart Chain testnet" : "\nE2E FAILED");
process.exit(ok ? 0 : 1);
