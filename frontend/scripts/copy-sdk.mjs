// The relayer SDK browser bundle resolves its WASM from the site root (/tfhe_bg.wasm, ...),
// so we copy it into public/ before dev and build instead of committing 6 MB of binaries.
import { copyFileSync, mkdirSync } from "fs";
import { createRequire } from "module";
import { dirname, join } from "path";

const require = createRequire(import.meta.url);
const sdkDir = join(dirname(require.resolve("@zama-fhe/relayer-sdk/package.json")), "bundle");
mkdirSync("public", { recursive: true });
for (const [from, to] of [
  ["relayer-sdk-js.umd.cjs", "relayer-sdk-js.umd.js"],
  ["tfhe_bg.wasm", "tfhe_bg.wasm"],
  ["kms_lib_bg.wasm", "kms_lib_bg.wasm"],
  ["workerHelpers.js", "workerHelpers.js"],
]) {
  copyFileSync(join(sdkDir, from), join("public", to));
}
console.log("relayer SDK copied to public/");
