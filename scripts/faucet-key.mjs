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
console.log(`Fund this address with tBNB: ${new ethers.Wallet(key).address}`);
if (process.argv.includes("--vercel")) {
  // no copy and paste: hand the key straight to Vercel's own CLI, then redeploy so it takes effect
  const vercel = (args, input) =>
    spawnSync("npx", ["--yes", "vercel@latest", ...args], {
      input,
      stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
    }).status === 0;
  const where = ["--project", "hushbook"];
  const done =
    (vercel(["whoami"]) || vercel(["login"])) &&
    vercel(
      ["env", "add", "FAUCET_KEY", "--environment", "production", "--sensitive", "--force", "--yes", ...where],
      key,
    );
  if (!done) {
    console.log("\nVercel did not accept it. The message above says why.");
    process.exit(1);
  }
  console.log("\nFAUCET_KEY is saved in Vercel. Redeploying...");
  console.log(
    vercel(["redeploy", "hushbook.vercel.app"])
      ? "\nAll done."
      : "\nThe key is saved, but the redeploy did not start. In Vercel: Deployments, the ... menu, Redeploy.",
  );
} else {
  const clip = spawnSync("clip.exe", { input: key });
  console.log(clip.status === 0 ? "The key is on your clipboard." : `Clipboard not available. The key is in ${file}`);
}
