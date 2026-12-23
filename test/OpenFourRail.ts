import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

const BASE = 100_000n;
const STEP = 20_000n;
const ONE = 10n ** 18n;
const DAY = 86400;
type B = [who: number, step: number, qty: bigint];

describe("OpenFourRail", function () {
  let s: HardhatEthersSigner[];
  before(async function () {
    if (!fhevm.isMock) this.skip();
    s = await ethers.getSigners();
  });

  async function deployRail(feeBps = 100) {
    const usd = await (await ethers.getContractFactory("MockUSD")).deploy();
    const cusd = await (await ethers.getContractFactory("MockWrappedUSD")).deploy(await usd.getAddress());
    const core = await (await ethers.getContractFactory("MockOpenFourCore")).deploy(s[9].address, feeBps);
    const code = (await ethers.getContractFactory("HushBookSale")).bytecode;
    const rail = await (
      await ethers.getContractFactory("OpenFourRail")
    ).deploy(await core.getAddress(), await cusd.getAddress(), 777n, feeBps, ethers.keccak256(code));
    return { usd, cusd, core, rail, code };
  }

  /** Full sale through the rail, up to allocation. */
  async function runSale(bids: B[], supply = 1000n, feeBps = 100) {
    const d = await deployRail(feeBps);
    const dir = await (await ethers.getContractFactory("SaleDirectory")).deploy();
    const end = BigInt(await time.latest()) + 3600n;
    await d.rail.createSale(d.code, "Hush Meme", "HMEME", 8, supply, BASE, STEP, end, await dir.getAddress());
    const sale = await ethers.getContractAt("HushBookSale", await d.rail.sale());
    const lt = await ethers.getContractAt("LaunchToken", await sale.TOKEN());
    expect(await dir.latest(0, 1)).to.deep.eq([await sale.getAddress()]);
    expect(await sale.SELLER()).to.eq(await d.rail.getAddress());
    for (const [who, step, qty] of bids) {
      const pay = qty * (BASE + STEP * BigInt(step));
      await d.usd.mint(s[who].address, pay);
      await d.usd.connect(s[who]).approve(await d.cusd.getAddress(), pay);
      await d.cusd.connect(s[who]).wrap(s[who].address, pay);
      await d.cusd.connect(s[who]).setOperator(await sale.getAddress(), end + 86400n);
      const e = await fhevm
        .createEncryptedInput(await sale.getAddress(), s[who].address)
        .add8(step)
        .add64(qty)
        .encrypt();
      await sale.connect(s[who]).bid(e.handles[0], e.handles[1], e.inputProof);
    }
    await time.increaseTo(end);
    await sale.close();
    const r = await fhevm.publicDecrypt([await sale.clearingCountHandle()]);
    await sale.settle(Number(Object.values(r.clearValues)[0]), r.decryptionProof);
    while ((await sale.phase()) !== 3n) await sale.allocate(5);
    return { ...d, sale, lt };
  }
  type Ctx = Awaited<ReturnType<typeof runSale>>;

  async function collect(c: Ctx, finalizeDirectly = false) {
    const rc = await (await c.rail.collect()).wait();
    const ev = rc!.logs.map((l) => c.rail.interface.parseLog(l)).find((l) => l?.name === "CollectRequested")!;
    const r = await fhevm.publicDecrypt([ev.args[0]]);
    const amount = BigInt(Object.values(r.clearValues)[0] as bigint);
    // the wrapper is permissionless: somebody else may finalize the unwrap first
    if (finalizeDirectly) await c.cusd.connect(s[8]).finalizeUnwrap(await c.rail.unwrapId(), amount, r.decryptionProof);
    await expect(c.rail.finalizeCollect(amount + 1n, r.decryptionProof)).to.be.reverted;
    await c.rail.finalizeCollect(amount, r.decryptionProof);
    return amount;
  }

  async function sign(c: Ctx, requestId: bigint, valid: bigint, uri: string, fee = 0n, signer = s[9]) {
    const args = await c.rail.createArgs(requestId, valid, fee, uri);
    const digest = ethers.solidityPackedKeccak256(
      ["string", "uint256", "address", "bytes32"],
      ["createOpenFourToken", 31337n, await c.rail.getAddress(), ethers.keccak256(args)],
    );
    return signer.signMessage(ethers.getBytes(digest));
  }

  async function launch(c: Ctx) {
    const valid = BigInt(await time.latest()) + 600n;
    await c.rail.connect(s[7]).launch(1n, valid, "ipfs://x", await sign(c, 1n, valid, "ipfs://x"));
    return ethers.getContractAt("MockLaunched", await c.rail.token());
  }

  async function swap(c: Ctx, who: number, qty: bigint) {
    const rail = await c.rail.getAddress();
    await c.lt.connect(s[who]).setOperator(rail, (await time.latest()) + 90 * DAY);
    const e = await fhevm.createEncryptedInput(rail, s[who].address).add64(qty).encrypt();
    await c.rail.connect(s[who]).requestSwap(e.handles[0], e.inputProof);
    const id = (await c.rail.swapCount()) - 1n;
    const { amount: h } = await c.rail.swaps(id);
    const r = await fhevm.publicDecrypt([h]);
    const amount = BigInt(Object.values(r.clearValues)[0] as bigint);
    // a made-up amount with a real proof, and a real amount with no proof, are both refused
    await expect(c.rail.finalizeSwap(id, amount + 1n, r.decryptionProof)).to.be.reverted;
    await expect(c.rail.finalizeSwap(id, amount, "0x")).to.be.reverted;
    await c.rail.connect(s[6]).finalizeSwap(id, amount, r.decryptionProof);
    await expect(c.rail.finalizeSwap(id, amount, r.decryptionProof)).to.be.revertedWithCustomError(
      c.rail,
      "WrongState",
    );
    return amount;
  }
  const held = async (c: Ctx, who: number) =>
    fhevm.userDecryptEuint(
      FhevmType.euint64,
      await c.lt.confidentialBalanceOf(s[who].address),
      await c.lt.getAddress(),
      s[who],
    );

  const BIDS: B[] = [
    [1, 6, 600n],
    [2, 4, 300n],
    [3, 2, 400n],
  ]; // clears at step 2 (0.14), bidder 3 gets 100

  it("sells sealed, launches on OpenFour at the clearing price, and swaps 1 for 1", async function () {
    const c = await runSale(BIDS);
    const amount = await collect(c);
    expect(amount).to.eq(1000n * 140_000n);
    expect(await c.rail.sold()).to.eq(1000n);

    const token = await launch(c);
    const a = await c.core.lastArgs();
    const curve = (140_000n * 10_000n) / 10_100n;
    expect(a.presetId).to.eq(777n);
    expect(a.initParams.name).to.eq("Hush Meme");
    expect(a.initParams.saleAmount).to.eq(1000n * ONE);
    expect(a.initParams.raiseAmount).to.eq(1000n * curve);
    // pool = raise / pool tokens opens at the clearing price (to one unit of the 6-decimal dollar)
    const poolTokens = a.initParams.maxSupply - a.initParams.saleAmount;
    expect((a.initParams.raiseAmount * ONE) / poolTokens).to.be.closeTo(140_000n, 1n);
    expect(await token.balanceOf(await c.rail.getAddress())).to.eq(1000n * ONE);
    // what the rounding leaves behind is under 0.1% of the raise
    expect(await c.usd.balanceOf(await c.rail.getAddress())).to.be.lessThan(amount / 1000n);

    // swap in two parts, and all winners get exactly what they won
    expect(await swap(c, 1, 250n)).to.eq(250n);
    expect(await held(c, 1)).to.eq(350n);
    expect(await swap(c, 1, 350n)).to.eq(350n);
    expect(await swap(c, 2, 300n)).to.eq(300n);
    expect(await swap(c, 3, 101n)).to.eq(0n); // more than held: nothing moves
    expect(await swap(c, 3, 100n)).to.eq(100n);
    expect(await token.balanceOf(s[1].address)).to.eq(600n * ONE);
    expect(await token.balanceOf(s[2].address)).to.eq(300n * ONE);
    expect(await token.balanceOf(s[3].address)).to.eq(100n * ONE);
    expect(await token.balanceOf(await c.rail.getAddress())).to.eq(0n);
  });

  it("undersubscribed: creates only the tokens that were sold", async function () {
    const c = await runSale([[1, 5, 200n]]);
    await collect(c, true);
    expect(await c.rail.sold()).to.eq(200n);
    await launch(c);
    expect((await c.core.lastArgs()).initParams.saleAmount).to.eq(200n * ONE);
  });

  it("a donation cannot change the launch size", async function () {
    const c = await runSale(BIDS);
    await c.usd.mint(await c.rail.getAddress(), 10n ** 12n);
    await collect(c);
    expect(await c.rail.sold()).to.eq(1000n);
  });

  it("rejects a wrong signer, a changed link, a higher fee and a short fill, and can be retried", async function () {
    const c = await runSale(BIDS);
    await collect(c);
    const v = BigInt(await time.latest()) + 6000n;
    await expect(c.rail.launch(1n, v, "u", await sign(c, 1n, v, "u", 0n, s[1]))).to.be.revertedWith("bad signature");
    const good = await sign(c, 1n, v, "u");
    await expect(c.rail.launch(1n, v, "other", good)).to.be.revertedWith("bad signature");
    await c.core.set(300, 0);
    await expect(c.rail.launch(1n, v, "u", good)).to.be.revertedWith("slippage");
    await c.core.set(100, 1);
    await expect(c.rail.launch(1n, v, "u", good)).to.be.revertedWithCustomError(c.rail, "ShortBuy");
    await c.core.set(100, 0);
    await c.rail.launch(1n, v, "u", good);
    await expect(c.rail.launch(1n, v, "u", good)).to.be.revertedWithCustomError(c.rail, "WrongState");
  });

  it("no launch: after the delay winners get their dollars back at the clearing price", async function () {
    const c = await runSale(BIDS);
    await collect(c);
    await expect(c.rail.openRefunds()).to.be.revertedWithCustomError(c.rail, "WrongState");
    await time.increase(14 * DAY + 1);
    await c.rail.connect(s[5]).openRefunds();
    for (const [who, qty] of [
      [1, 600n],
      [2, 300n],
      [3, 100n],
    ] as const) {
      await swap(c, who, qty);
      expect(await c.usd.balanceOf(s[who].address)).to.eq(qty * 140_000n);
    }
    expect(await c.usd.balanceOf(await c.rail.getAddress())).to.eq(0n);
    const v = BigInt(await time.latest()) + 600n;
    await expect(c.rail.launch(1n, v, "", "0x")).to.be.revertedWithCustomError(c.rail, "WrongState");
  });

  it("guards every step", async function () {
    const { rail, code } = await deployRail();
    const end = BigInt(await time.latest()) + 3600n;
    const mk = (c: string, base: bigint, from = s[0]) =>
      rail.connect(from).createSale(c, "A", "A", 8, 10n, base, STEP, end, ethers.ZeroAddress);
    await expect(mk(code, BASE, s[1])).to.be.revertedWithCustomError(rail, "NotCreator");
    await expect(mk(code + "00", BASE)).to.be.revertedWithCustomError(rail, "BadSaleCode");
    await expect(mk(code, 999n)).to.be.revertedWithCustomError(rail, "BadConfig");
    await expect(rail.collect()).to.be.revertedWithCustomError(rail, "WrongState");
    await mk(code, BASE);
    await expect(mk(code, BASE)).to.be.revertedWithCustomError(rail, "WrongState");
    await expect(rail.collect()).to.be.reverted; // sale still open
    await expect(rail.openRefunds()).to.be.revertedWithCustomError(rail, "WrongState");
    const e = await fhevm
      .createEncryptedInput(await rail.getAddress(), s[1].address)
      .add64(1n)
      .encrypt();
    await expect(rail.connect(s[1]).requestSwap(e.handles[0], e.inputProof)).to.be.revertedWithCustomError(
      rail,
      "WrongState",
    );
  });
});
