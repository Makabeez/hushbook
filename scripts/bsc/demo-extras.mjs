// Deploys the app's demo helpers on BSC testnet: QuickStart (no-wallet mode) and OpenSale (the unprotected sale the
// "Be the bot" panel reads), with three plain-text bids from the demo wallets.
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import { CUSDC, DEPLOY_DIR, USDC, artifact, provider, send, wallet } from "./common.mjs";

const p = provider();
const ops = wallet(0, p);
const deploy = async (name, ...args) => {
  const a = artifact(name, "demo");
  const c = await new ethers.ContractFactory(a.abi, a.bytecode, ops).deploy(...args);
  await c.waitForDeployment();
  console.log(name, await c.getAddress());
  return c;
};
const quick = await deploy("QuickStart", USDC, CUSDC);
const open = await deploy("OpenSale");
for (const [i, price, qty] of [
  [1, 160_000, 5_000],
  [2, 140_000, 12_000],
  [3, 200_000, 8_000],
])
  await send(`open bid ${i}`, open.connect(wallet(i, p)).bid(price, qty));
const out = { quickStart: await quick.getAddress(), openSale: await open.getAddress() };
fs.writeFileSync(path.join(DEPLOY_DIR, "Demo.json"), JSON.stringify(out, null, 2) + "\n");
console.log(out);
