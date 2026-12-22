// Smoke test of the relayer config on BSC testnet against a finished sale (no transactions sent).
//   node scripts/bsc/check-relayer.mjs <tag>
import { ethers } from "ethers";
import { artifact, loadDeployment, provider, relayer, userDecrypt, wallet } from "./common.mjs";

const d = loadDeployment(process.argv[2] ?? "e2e");
const p = provider();
const inst = await relayer();
const sale = new ethers.Contract(d.address, artifact("HushBookSale").abi, p);

const enc = await inst.createEncryptedInput(d.address, wallet(1, p).address).add8(1).add64(1n).encrypt();
console.log("encrypt + input proof:", enc.handles.length === 2 ? "ok" : "FAIL");

const h = await sale.clearingCountHandle();
const pub = await inst.publicDecrypt([h]);
console.log(
  "public decrypt of clearing count:",
  Object.values(pub.clearValues)[0],
  "| onchain clearing step:",
  await sale.clearingStep(),
);

const token = new ethers.Contract(d.token, artifact("LaunchToken").abi, p);
const b = wallet(1, p);
const ht = await token.confidentialBalanceOf(b.address);
const clear = await userDecrypt(inst, b, [{ handle: ht, contractAddress: d.token }]);
console.log("user decrypt of bidder 1 HUSH balance:", clear[ht]);
