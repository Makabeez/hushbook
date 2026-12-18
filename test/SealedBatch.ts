import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

const LIMIT = 20_000_000,
  DEPTH = 5_000_000;

async function hcuOf(p: Promise<{ wait: () => Promise<unknown> }>) {
  const r = (await (await p).wait()) as Parameters<typeof fhevm.computeTransactionHCU>[0];
  return fhevm.computeTransactionHCU(r);
}

for (const TICKS of [8, 16, 32]) {
  describe(`SealedBatch, ${TICKS} price ticks`, function () {
    it("clears correctly and stays inside HCU limits", async function () {
      if (!fhevm.isMock) this.skip();
      const signers = await ethers.getSigners();
      const SUPPLY = 1_000n;
      const c = await (await ethers.getContractFactory("SealedBatch")).deploy(TICKS, SUPPLY);
      const addr = await c.getAddress();
      // deterministic pseudo-random bids
      let seed = 42 + TICKS;
      const rnd = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
      const bids: { tick: number; qty: bigint }[] = [];
      let worstBid = { g: 0, d: 0 };
      for (let i = 0; i < 12; i++) {
        const s = signers[1 + (i % (signers.length - 1))];
        const b = { tick: rnd(TICKS), qty: BigInt(50 + rnd(250)) };
        bids.push(b);
        const enc = await fhevm.createEncryptedInput(addr, s.address).add8(b.tick).add64(b.qty).encrypt();
        const h = await hcuOf(c.connect(s).bid(enc.handles[0], enc.handles[1], enc.inputProof));
        worstBid = { g: Math.max(worstBid.g, h.globalHCU), d: Math.max(worstBid.d, h.maxHCUDepth) };
      }
      const hc = await hcuOf(c.close());
      const { clearValues, decryptionProof } = await fhevm.publicDecrypt([await c.clearingCountHandle()]);
      const count = Number(Object.values(clearValues)[0]);
      await c.settle(count, decryptionProof);
      // plaintext reference
      let expected = 0;
      for (let t = 0; t < TICKS; t++) {
        const d = bids.filter((b) => b.tick >= t).reduce((a, b) => a + b.qty, 0n);
        if (d >= SUPPLY) expected++;
      }
      console.log(`      bids: ${bids.map((b) => `${b.tick}@${b.qty}`).join(" ")}`);
      console.log(
        `      ticks=${TICKS}: bid tx HCU ${worstBid.g.toLocaleString()} (depth ${worstBid.d.toLocaleString()}), close tx HCU ${hc.globalHCU.toLocaleString()} (depth ${hc.maxHCUDepth.toLocaleString()}), clearing tick ${count - 1}, expected ${expected - 1}`,
      );
      expect(count).to.eq(expected);
      expect(worstBid.g).to.be.lessThan(LIMIT);
      expect(worstBid.d).to.be.lessThan(DEPTH);
      expect(hc.globalHCU).to.be.lessThan(LIMIT);
      expect(hc.maxHCUDepth).to.be.lessThan(DEPTH);
    });
  });
}

describe("SealedBatch, hand-checked cases (8 ticks, supply 1000)", function () {
  const cases: { name: string; bids: [number, number][]; expectedTick: number }[] = [
    {
      name: "clears in the middle",
      bids: [
        [7, 300],
        [5, 300],
        [4, 300],
        [2, 400],
        [0, 500],
      ],
      expectedTick: 2,
    },
    {
      name: "exactly fills at the top",
      bids: [
        [7, 1000],
        [1, 900],
      ],
      expectedTick: 7,
    },
    {
      name: "undersubscribed: no tick reaches supply",
      bids: [
        [6, 200],
        [3, 300],
      ],
      expectedTick: -1,
    },
  ];
  for (const k of cases) {
    it(k.name, async function () {
      if (!fhevm.isMock) this.skip();
      const signers = await ethers.getSigners();
      const c = await (await ethers.getContractFactory("SealedBatch")).deploy(8, 1000n);
      const addr = await c.getAddress();
      for (let i = 0; i < k.bids.length; i++) {
        const [tick, qty] = k.bids[i];
        const enc = await fhevm
          .createEncryptedInput(addr, signers[i + 1].address)
          .add8(tick)
          .add64(qty)
          .encrypt();
        await (await c.connect(signers[i + 1]).bid(enc.handles[0], enc.handles[1], enc.inputProof)).wait();
      }
      await (await c.close()).wait();
      const { clearValues, decryptionProof } = await fhevm.publicDecrypt([await c.clearingCountHandle()]);
      const count = Number(Object.values(clearValues)[0]);
      await c.settle(count, decryptionProof);
      expect(count - 1).to.eq(k.expectedTick);
    });
  }
});
