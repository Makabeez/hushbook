import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

describe("SaleDirectory", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  async function newSale(signerIndex: number) {
    const s = (await ethers.getSigners())[signerIndex];
    const usd = await (await ethers.getContractFactory("MockConfidentialUSD")).deploy();
    const end = BigInt(await time.latest()) + 3600n;
    return (await ethers.getContractFactory("HushBookSale", s)).deploy(
      await usd.getAddress(),
      "Hush Launch",
      "HUSH",
      8,
      1000n,
      100_000n,
      20_000n,
      end,
    );
  }

  it("lists sales by their seller only, once, newest first", async function () {
    const [seller, other] = await ethers.getSigners();
    const dir = await (await ethers.getContractFactory("SaleDirectory")).deploy();
    const a = await newSale(0);
    const b = await newSale(0);
    const c = await newSale(1);

    await expect(dir.connect(other).list(await a.getAddress())).to.be.revertedWithCustomError(dir, "NotSeller");
    await expect(dir.connect(seller).list(await a.getAddress()))
      .to.emit(dir, "SaleListed")
      .withArgs(await a.getAddress(), seller.address, 0);
    await expect(dir.connect(seller).list(await a.getAddress())).to.be.revertedWithCustomError(dir, "AlreadyListed");
    await dir.connect(seller).list(await b.getAddress());
    await dir.connect(other).list(await c.getAddress());

    expect(await dir.count()).to.eq(3);
    expect(await dir.latest(0, 10)).to.deep.eq([await c.getAddress(), await b.getAddress(), await a.getAddress()]);
    expect(await dir.latest(1, 1)).to.deep.eq([await b.getAddress()]);
    expect(await dir.latest(3, 5)).to.deep.eq([]);
  });

  it("rejects an address that is not a sale", async function () {
    const [seller] = await ethers.getSigners();
    const dir = await (await ethers.getContractFactory("SaleDirectory")).deploy();
    await expect(dir.list(seller.address)).to.be.reverted;
  });
});
