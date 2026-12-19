import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const LIMIT = 20_000_000,
  DEPTH = 5_000_000;
const BASE = 100_000n; // 0.10 mcUSD per token (6 decimals)
const STEP = 20_000n; // +0.02 per price step

type Receipt = Parameters<typeof fhevm.computeTransactionHCU>[0];
async function hcuOf(p: Promise<{ wait: () => Promise<unknown> }>) {
  const r = (await (await p).wait()) as Receipt;
  return fhevm.computeTransactionHCU(r);
}

type BidSpec = { who: number; step: number; qty: bigint; fund?: bigint };
type Expect = { alloc: bigint; spent: bigint };

/** Plain-text reference of the same rules: uniform price, fill above the clearing step, fill in bid order at it. */
function reference(steps: number, supply: bigint, bids: BidSpec[]) {
  const price = (s: number) => BASE + STEP * BigInt(s);
  const eff = bids.map((b) => {
    const step = Math.min(b.step, steps - 1);
    const qty = b.qty > supply ? supply : b.qty;
    const deposit = qty * price(step);
    const funded = (b.fund ?? deposit) >= deposit;
    return { ...b, step, qty: funded ? qty : 0n, paid: funded ? deposit : 0n };
  });
  let count = 0;
  for (let s = 0; s < steps; s++) {
    if (eff.filter((b) => b.step >= s).reduce((a, b) => a + b.qty, 0n) >= supply) count++;
  }
  const clearing = count === 0 ? 0 : count - 1;
  const p = price(clearing);
  let remaining = supply - eff.filter((b) => b.step > clearing).reduce((a, b) => a + b.qty, 0n);
  const out = eff.map((b) => {
    let alloc = 0n;
    if (b.step > clearing) alloc = b.qty;
    else if (b.step === clearing) {
      alloc = b.qty < remaining ? b.qty : remaining;
      remaining -= alloc;
    }
    return { alloc, spent: alloc * p, paid: b.paid };
  });
  return { clearing, price: p, out };
}

async function runSale(steps: number, supply: bigint, specs: BidSpec[], batch = 5) {
  const signers = await ethers.getSigners();
  const seller = signers[0];
  const usd = await (await ethers.getContractFactory("MockConfidentialUSD")).deploy();
  const end = BigInt(await time.latest()) + 3600n;
  const sale = await (
    await ethers.getContractFactory("HushBookSale")
  ).deploy(await usd.getAddress(), "Hush Launch", "HUSH", steps, supply, BASE, STEP, end);
  const saleAddr = await sale.getAddress();
  const token = await ethers.getContractAt("LaunchToken", await sale.TOKEN());

  const startBal = new Map<number, bigint>();
  const hcu = { bid: { g: 0, d: 0 }, close: { g: 0, d: 0 }, alloc: { g: 0, d: 0 } };
  const bump = (k: keyof typeof hcu, h: { globalHCU: number; maxHCUDepth: number }) => {
    hcu[k] = { g: Math.max(hcu[k].g, h.globalHCU), d: Math.max(hcu[k].d, h.maxHCUDepth) };
  };

  for (const b of specs) {
    const s = signers[b.who];
    const deposit = (b.qty > supply ? supply : b.qty) * (BASE + STEP * BigInt(Math.min(b.step, steps - 1)));
    const fund = b.fund ?? deposit;
    if (fund > 0n) await usd.mint(s.address, fund);
    startBal.set(b.who, (startBal.get(b.who) ?? 0n) + fund);
    await usd.connect(s).setOperator(saleAddr, Number(end) + 86400);
    const enc = await fhevm.createEncryptedInput(saleAddr, s.address).add8(b.step).add64(b.qty).encrypt();
    bump("bid", await hcuOf(sale.connect(s).bid(enc.handles[0], enc.handles[1], enc.inputProof)));
  }

  await time.increaseTo(end);
  bump("close", await hcuOf(sale.close()));
  const { clearValues, decryptionProof } = await fhevm.publicDecrypt([await sale.clearingCountHandle()]);
  await sale.settle(Number(Object.values(clearValues)[0]), decryptionProof);
  while ((await sale.phase()) !== 3n) bump("alloc", await hcuOf(sale.allocate(batch)));
  await sale.connect(seller).withdrawProceeds();

  const dec = (h: string, c: string, s: HardhatEthersSigner) => fhevm.userDecryptEuint(FhevmType.euint64, h, c, s);
  const balances = async (who: number) => {
    const s = signers[who];
    const tok = await dec(await token.confidentialBalanceOf(s.address), await token.getAddress(), s);
    const cash = await dec(await usd.confidentialBalanceOf(s.address), await usd.getAddress(), s);
    return { tok, cash };
  };
  const sellerCash = await dec(await usd.confidentialBalanceOf(seller.address), await usd.getAddress(), seller);
  return { sale, usd, token, signers, startBal, balances, sellerCash, hcu };
}

async function checkAgainstReference(steps: number, supply: bigint, specs: BidSpec[]) {
  const r = await runSale(steps, supply, specs);
  const ref = reference(steps, supply, specs);
  expect(await r.sale.clearingStep()).to.eq(ref.clearing);
  expect(await r.sale.clearingPrice()).to.eq(ref.price);

  // per bidder (a bidder may place several bids)
  const per = new Map<number, Expect>();
  specs.forEach((b, i) => {
    const e = per.get(b.who) ?? { alloc: 0n, spent: 0n };
    per.set(b.who, { alloc: e.alloc + ref.out[i].alloc, spent: e.spent + ref.out[i].spent });
  });
  for (const [who, e] of per) {
    const got = await r.balances(who);
    expect(got.tok, `tokens of bidder ${who}`).to.eq(e.alloc);
    expect(got.cash, `cash of bidder ${who}`).to.eq(r.startBal.get(who)! - e.spent);
  }
  const sold = ref.out.reduce((a, o) => a + o.alloc, 0n);
  expect(r.sellerCash, "seller proceeds").to.eq(sold * ref.price);
  return { r, ref };
}

describe("HushBookSale", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("clears in the middle; margin filled in bid order; losers fully refunded", async function () {
    // demand at steps >=3 is 900, at step 2 it reaches 1300 -> clears at step 2, 100 left for the step-2 bid
    const { ref } = await checkAgainstReference(8, 1000n, [
      { who: 1, step: 7, qty: 300n },
      { who: 2, step: 5, qty: 300n },
      { who: 3, step: 4, qty: 300n },
      { who: 4, step: 2, qty: 400n },
      { who: 5, step: 0, qty: 500n },
    ]);
    expect(ref.clearing).to.eq(2);
    expect(ref.out.map((o) => o.alloc)).to.deep.eq([300n, 300n, 300n, 100n, 0n]);
  });

  it("splits the clearing step between two bids in bid order", async function () {
    const { ref } = await checkAgainstReference(8, 1000n, [
      { who: 1, step: 5, qty: 600n },
      { who: 2, step: 3, qty: 300n },
      { who: 3, step: 3, qty: 300n },
    ]);
    expect(ref.clearing).to.eq(3);
    expect(ref.out.map((o) => o.alloc)).to.deep.eq([600n, 300n, 100n]);
  });

  it("ignores a bid whose deposit cannot be paid", async function () {
    // bidder 6 asks for the whole supply at the top price but only has 1 mcUSD
    const { ref } = await checkAgainstReference(8, 1000n, [
      { who: 1, step: 4, qty: 700n },
      { who: 6, step: 7, qty: 1000n, fund: 1_000_000n },
      { who: 2, step: 2, qty: 500n },
    ]);
    expect(ref.clearing).to.eq(2);
    expect(ref.out.map((o) => o.alloc)).to.deep.eq([700n, 0n, 300n]);
  });

  it("undersubscribed: clears at the base price and fills everyone", async function () {
    const { ref } = await checkAgainstReference(8, 1000n, [
      { who: 1, step: 6, qty: 200n },
      { who: 2, step: 3, qty: 300n },
    ]);
    expect(ref.clearing).to.eq(0);
    expect(ref.out.map((o) => o.alloc)).to.deep.eq([200n, 300n]);
  });

  it("clamps out-of-range steps and quantities", async function () {
    await checkAgainstReference(8, 1000n, [
      { who: 1, step: 200, qty: 400n }, // treated as the top step
      { who: 2, step: 3, qty: 5000n }, // treated as the whole supply
    ]);
  });

  it("handles several bids from the same address", async function () {
    await checkAgainstReference(8, 1000n, [
      { who: 1, step: 6, qty: 400n },
      { who: 1, step: 1, qty: 400n },
      { who: 2, step: 3, qty: 500n },
    ]);
  });

  it("matches the reference on pseudo-random sales", async function () {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
    for (let round = 0; round < 3; round++) {
      const specs: BidSpec[] = [];
      for (let i = 0; i < 9; i++) specs.push({ who: 1 + rnd(8), step: rnd(8), qty: BigInt(50 + rnd(300)) });
      await checkAgainstReference(8, 1000n, specs);
    }
  });

  it("enforces phases and the seller role", async function () {
    const [seller, alice] = await ethers.getSigners();
    const usd = await (await ethers.getContractFactory("MockConfidentialUSD")).deploy();
    const end = BigInt(await time.latest()) + 3600n;
    const sale = await (
      await ethers.getContractFactory("HushBookSale")
    ).deploy(await usd.getAddress(), "Hush Launch", "HUSH", 8, 1000n, BASE, STEP, end);
    await expect(sale.close()).to.be.revertedWithCustomError(sale, "BiddingOpen");
    await expect(sale.allocate(1)).to.be.revertedWithCustomError(sale, "WrongPhase");
    await expect(sale.connect(alice).withdrawProceeds()).to.be.revertedWithCustomError(sale, "NotSeller");
    await time.increaseTo(end);
    const enc = await fhevm
      .createEncryptedInput(await sale.getAddress(), alice.address)
      .add8(1)
      .add64(1n)
      .encrypt();
    await expect(sale.connect(alice).bid(enc.handles[0], enc.handles[1], enc.inputProof)).to.be.revertedWithCustomError(
      sale,
      "BiddingEnded",
    );
    await sale.close();
    await expect(sale.close()).to.be.revertedWithCustomError(sale, "WrongPhase");
    await expect(sale.connect(seller).withdrawProceeds()).to.be.revertedWithCustomError(sale, "WrongPhase");
  });

  it("rejects a config whose largest deposit would overflow 64 bits", async function () {
    const usd = await (await ethers.getContractFactory("MockConfidentialUSD")).deploy();
    const end = BigInt(await time.latest()) + 3600n;
    const F = await ethers.getContractFactory("HushBookSale");
    await expect(
      F.deploy(await usd.getAddress(), "X", "X", 8, 2n ** 40n, 2n ** 30n, 1n, end),
    ).to.be.revertedWithCustomError(F, "BadConfig");
  });

  for (const steps of [8, 16, 32]) {
    it(`stays inside HCU limits with ${steps} price steps (allocate at the max batch)`, async function () {
      const specs: BidSpec[] = [];
      for (let i = 0; i < 9; i++) specs.push({ who: 1 + (i % 8), step: (i * 5) % steps, qty: BigInt(100 + 37 * i) });
      const { r } = await checkAgainstReference(steps, 1000n, specs);
      const { bid, close, alloc } = r.hcu;
      console.log(
        `      steps=${steps}: bid ${bid.g.toLocaleString()} (depth ${bid.d.toLocaleString()}), ` +
          `close ${close.g.toLocaleString()} (depth ${close.d.toLocaleString()}), ` +
          `allocate x5 ${alloc.g.toLocaleString()} (depth ${alloc.d.toLocaleString()})`,
      );
      for (const h of [bid, close, alloc]) {
        expect(h.g).to.be.lessThan(LIMIT);
        expect(h.d).to.be.lessThan(DEPTH);
      }
    });
  }
});
