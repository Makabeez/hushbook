// Deploy a HushBook sale on BNB Smart Chain testnet.
//   node scripts/bsc/deploy.mjs [tag] [hours]      e.g. node scripts/bsc/deploy.mjs demo 72
import { ethers } from "ethers";
import { CUSDC, artifact, provider, saveDeployment, wallet, send } from "./common.mjs";

const tag = process.argv[2] ?? "demo";
const hours = Number(process.argv[3] ?? "72");
if (!/^[a-z0-9-]+$/i.test(tag) || !(hours > 0)) throw new Error("usage: deploy.mjs <tag> <hours>");

const STEPS = 8;
const SUPPLY = 1_000_000n; // HUSH for sale
const BASE_PRICE = 100_000n; // 0.10 cUSDC
const STEP_SIZE = 20_000n; // +0.02 per step

const p = provider();
const deployer = wallet(0, p);
const block = await p.getBlock("latest");
const end = BigInt(block.timestamp) + BigInt(Math.round(hours * 3600));

console.log(`deployer ${deployer.address}  balance ${ethers.formatEther(await p.getBalance(deployer.address))} tBNB`);
const a = artifact("HushBookSale");
const factory = new ethers.ContractFactory(a.abi, a.bytecode, deployer);
const args = [CUSDC, "Hush Launch", "HUSH", STEPS, SUPPLY, BASE_PRICE, STEP_SIZE, end];
const sale = await factory.deploy(...args);
const r = await send("deploy HushBookSale", Promise.resolve(sale.deploymentTransaction()));
const address = await sale.getAddress();
const token = await sale.TOKEN();

const f = saveDeployment(tag, {
  network: "bscTestnet",
  chainId: 97,
  address,
  token,
  payment: CUSDC,
  seller: deployer.address,
  steps: STEPS,
  supply: SUPPLY.toString(),
  basePrice: BASE_PRICE.toString(),
  stepSize: STEP_SIZE.toString(),
  endTime: Number(end),
  endTimeISO: new Date(Number(end) * 1000).toISOString(),
  txHash: r.hash,
  block: r.blockNumber,
});
console.log(
  `HushBookSale_${tag} ${address}\n  LaunchToken ${token}\n  bidding ends ${new Date(Number(end) * 1000).toISOString()}\n  saved ${f}`,
);
