// Copy contract ABIs (and the sale bytecode, for "Launch a sale") from the Hardhat build into src/abi.
// The results are committed, so the site builds without compiling the contracts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";

const art = (name) => `../artifacts/contracts/${name}.sol/${name}.json`;
if (!existsSync(art("HushBookSale"))) {
  console.log("no contract artifacts (run `npm run compile` at the repo root); keeping committed ABIs");
  process.exit(0);
}
mkdirSync("src/abi", { recursive: true });
for (const name of ["HushBookSale", "LaunchToken", "SaleDirectory"]) {
  const a = JSON.parse(readFileSync(art(name), "utf8"));
  const out = name === "HushBookSale" ? { abi: a.abi, bytecode: a.bytecode } : { abi: a.abi };
  writeFileSync(`src/abi/${name}.json`, JSON.stringify(out));
}
console.log("ABIs copied to src/abi");
