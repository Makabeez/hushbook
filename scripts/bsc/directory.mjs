// Deploy the SaleDirectory once (saved in deployments/bscTestnet/SaleDirectory.json), then list sales by tag.
//   node scripts/bsc/directory.mjs [tag ...]
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import { DEPLOY_DIR, artifact, loadDeployment, provider, send, wallet } from "./common.mjs";

const p = provider();
const ops = wallet(0, p);
const file = path.join(DEPLOY_DIR, "SaleDirectory.json");
const a = artifact("SaleDirectory");

let address;
if (fs.existsSync(file)) {
  address = JSON.parse(fs.readFileSync(file, "utf8")).address;
} else {
  const c = await new ethers.ContractFactory(a.abi, a.bytecode, ops).deploy();
  const r = await send("deploy SaleDirectory", Promise.resolve(c.deploymentTransaction()));
  address = await c.getAddress();
  fs.mkdirSync(DEPLOY_DIR, { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ network: "bscTestnet", chainId: 97, address, txHash: r.hash, block: r.blockNumber }, null, 2) +
      "\n",
  );
}
console.log(`SaleDirectory ${address}`);
const dir = new ethers.Contract(address, a.abi, ops);
for (const tag of process.argv.slice(2)) {
  const sale = loadDeployment(tag).address;
  if (await dir.listed(sale)) console.log(`  ${tag} ${sale} already listed`);
  else await send(`list ${tag}`, dir.list(sale));
}
console.log(`listed sales: ${await dir.count()}`);
