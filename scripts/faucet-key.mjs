// Makes the throwaway key that pays for "Try it now, no wallet" and puts it on the clipboard (Windows/WSL), so it can be
// pasted into Vercel as FAUCET_KEY without ever being shown. Prints only the address to fund. Testnet money only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ethers } from "ethers";

const file = path.join(os.homedir(), ".config/hushbook-faucet.key");
if (!fs.existsSync(file)) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, ethers.Wallet.createRandom().privateKey, { mode: 0o600 });
}
const key = fs.readFileSync(file, "utf8").trim();
const clip = spawnSync("clip.exe", { input: key });
console.log(`Fund this address with tBNB: ${new ethers.Wallet(key).address}`);
console.log(clip.status === 0 ? "The key is on your clipboard." : `Clipboard not available. The key is in ${file}`);
