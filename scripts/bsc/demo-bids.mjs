// Place encrypted bids from demo wallets 1..3 into an existing sale (uses their current cUSDC, no minting).
//   node scripts/bsc/demo-bids.mjs <sale> <idx:step:qty> ...
import { ethers } from "ethers";
import { CUSDC, CUSDC_ABI, artifact, provider, relayer, send, wallet } from "./common.mjs";

const [saleAddr, ...specs] = process.argv.slice(2);
const p = provider();
const sale = new ethers.Contract(saleAddr, artifact("HushBookSale").abi, p);
const end = Number(await sale.END_TIME());
const now = (await p.getBlock("latest")).timestamp;
console.log(`sale ${saleAddr} ${await sale.STEPS()} steps, ${end - now}s left, bids so far ${await sale.bidCount()}`);
if (now >= end) throw new Error("bidding already ended");
const inst = await relayer();
for (const s of specs) {
  const [i, step, qty] = s.split(":").map(Number);
  const b = wallet(i, p);
  const cusdc = new ethers.Contract(
    CUSDC,
    [...CUSDC_ABI, "function isOperator(address,address) view returns (bool)"],
    b,
  );
  console.log(`bidder ${i} ${b.address}: step ${step} x ${qty}`);
  if (!(await cusdc.isOperator(b.address, saleAddr)))
    await send("setOperator(sale)", cusdc.setOperator(saleAddr, end + 30 * 86400));
  const enc = await inst.createEncryptedInput(saleAddr, b.address).add8(step).add64(BigInt(qty)).encrypt();
  await send(
    "bid (encrypted)",
    sale.connect(b).bid(ethers.hexlify(enc.handles[0]), ethers.hexlify(enc.handles[1]), ethers.hexlify(enc.inputProof)),
  );
}
console.log(`bids now ${await sale.bidCount()}`);
