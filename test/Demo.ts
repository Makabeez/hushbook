import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

describe("Demo helpers", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("QuickStart gives cUSDC and gas in one transaction, and keeps nothing", async function () {
    const [payer] = await ethers.getSigners();
    const usd = await (await ethers.getContractFactory("MockUSD")).deploy();
    const cusd = await (await ethers.getContractFactory("MockWrappedUSD")).deploy(await usd.getAddress());
    const qs = await (
      await ethers.getContractFactory("QuickStart")
    ).deploy(await usd.getAddress(), await cusd.getAddress());
    const guest = ethers.Wallet.createRandom().connect(ethers.provider);
    for (let i = 1n; i <= 2n; i++) {
      await qs.connect(payer).start(guest.address, { value: 1000n });
      expect(await ethers.provider.getBalance(guest.address)).to.eq(1000n * i);
      const h = await cusd.confidentialBalanceOf(guest.address);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h, await cusd.getAddress(), guest)).to.eq(
        10_000_000_000n * i,
      );
    }
    expect(await ethers.provider.getBalance(await qs.getAddress())).to.eq(0n);
    expect(await usd.balanceOf(await qs.getAddress())).to.eq(0n);
    // a receiver that refuses the gas money makes the whole call fail
    await expect(qs.start(await usd.getAddress(), { value: 1n })).to.be.revertedWithCustomError(qs, "GasNotForwarded");
  });

  it("OpenSale shows every bid to everyone", async function () {
    const [, a] = await ethers.getSigners();
    const s = await (await ethers.getContractFactory("OpenSale")).deploy();
    await s.connect(a).bid(160_000n, 5_000n);
    expect(await s.bidCount()).to.eq(1n);
    expect(await s.bids(0)).to.deep.eq([a.address, 160_000n, 5_000n]);
  });
});
