# Launching a sealed sale on OpenFour

[OpenFour](https://github.com/four-meme-community/openfour-docs) is Four.meme's modular launch engine on BNB Chain.
[`OpenFourRail`](../contracts/openfour/OpenFourRail.sol) connects a HushBook sale to it: the price is found with sealed
bids, then the token launches on OpenFour at that price, in one transaction.

**For whom:** a team or community launching a token that wants its buyers, not sniper bots, to get the first tokens.

## The problem it solves

On a public launch curve every buy is visible and the earliest block wins. Bots buy first, push the price up, and sell
to the people the launch was meant for. A sealed sale removes the race: nobody sees the demand, everyone who wins pays
the same price, and being first in the block is worth nothing.

## How it works

```text
 bidders ──sealed bids──▶ HushBookSale ──encrypted proceeds──▶ OpenFourRail ──createToken + buy──▶ OpenFour Core
                              │  (Zama FHE)                        ▲   │                               │ migrate
                              ▼                                    │   ▼                               ▼
                   confidential LaunchTokens ───────── swap 1:1 ───┘  OpenFour token          PancakeSwap pool,
                                                                                              liquidity burned
```

1. **`createSale`**: the rail deploys a normal HushBook sale and is its seller, so no person ever holds the proceeds.
   The sale's code must match a hash fixed when the rail was deployed. The sale is listed in the same directory as every
   other sale, so people bid in the existing app.
2. **`collect` / `finalizeCollect`**: after allocation, the encrypted cUSDC proceeds are unwrapped to plain USDC. The
   amount is accepted only with Zama KMS signatures.
3. **`launch`**: creates the token through OpenFour Core on a FairLaunch (fixed price) curve and buys the whole sale in
   the same transaction. There is no block in which anyone else can buy. Because the curve is sold out, OpenFour
   migrates the raise to a PancakeSwap V2 pool and burns the liquidity. The pool opens at the clearing price.
4. **`requestSwap` / `finalizeSwap`**: winners exchange confidential LaunchTokens for the OpenFour token, 1 for 1.
5. **`openRefunds`**: if nobody launches within 14 days of collection, anyone can open refunds and LaunchTokens are
   exchanged for USDC at the clearing price instead.

Nobody can choose the numbers. Supply, price and pool size are computed onchain from the sale by `createArgs`; the
caller of `launch` only picks a request id, a deadline and the metadata link, and OpenFour's signer signs the result.
OpenFour's fee is taken out of the clearing price, so winners never pay more than they bid.

## Run on public BNB Smart Chain testnet

| Contract                            | Address (chain 97)                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| OpenFourRail                        | [`0x10D8fA8Dad4E189fc69D4A8f2b79Ec988C9AD205`](https://testnet.bscscan.com/address/0x10D8fA8Dad4E189fc69D4A8f2b79Ec988C9AD205) |
| HushBookSale (seller = the rail)    | [`0xD9745e7d390ef8fAeFB1266306Cd921A1677e1a3`](https://testnet.bscscan.com/address/0xD9745e7d390ef8fAeFB1266306Cd921A1677e1a3) |
| LaunchToken HMEME (confidential)    | [`0x25d6C0398e2243B6b1C381A0804831c45C1158CB`](https://testnet.bscscan.com/address/0x25d6C0398e2243B6b1C381A0804831c45C1158CB) |
| OpenFour Core (developer-owned set) | [`0x302524F6e5162196B0B6255556886436a64c2fC6`](https://testnet.bscscan.com/address/0x302524F6e5162196B0B6255556886436a64c2fC6) |
| OpenFour token HMEME                | [`0xe907494603d574883Dbd46600F20C5755b6cBf2c`](https://testnet.bscscan.com/address/0xe907494603d574883Dbd46600F20C5755b6cBf2c) |
| PancakeSwap V2 pool HMEME/USDC      | [`0x73788B8d91244D6aB4a06fFed11FeECE3D96470f`](https://testnet.bscscan.com/address/0x73788B8d91244D6aB4a06fFed11FeECE3D96470f) |

Three sealed bids for 100,000 tokens cleared at 0.016 USDC. 45,000 and 35,000 were filled in full, the bid at the margin
got 20,000 of 50,000. The sale raised 1,600 USDC and the pool opened at 0.016.

| Step                                                               | Transaction                                                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Deploy the rail                                                    | [`0x29552099…fc4881`](https://testnet.bscscan.com/tx/0x29552099b40b2bdc93ed0a1ed5ec29170a253cf01b2c79ca402961fa48fc4881) |
| Rail deploys the sale and becomes its seller                       | [`0xd5a346b4…07dd24`](https://testnet.bscscan.com/tx/0xd5a346b4065de62758c4bec6e5e5072dbe6e0865272d1a76fd058977a007dd24) |
| Sealed bid 1                                                       | [`0xfe1857b6…a34433`](https://testnet.bscscan.com/tx/0xfe1857b604da9de4a4604a38dab757adbf7ad9068fca0e1d9f89c80801a34433) |
| Sealed bid 2                                                       | [`0x4583f1fc…1138cb`](https://testnet.bscscan.com/tx/0x4583f1fca55c65f4ba7fc236f33353c6470480e7ea39c204c459d677401138cb) |
| Sealed bid 3                                                       | [`0xb66f05a6…593808`](https://testnet.bscscan.com/tx/0xb66f05a6aea3aa57a2084b6bca3b611dc9a066cb1373c4631c3c71d69b593808) |
| Close bidding                                                      | [`0x0840fbb5…10dff7`](https://testnet.bscscan.com/tx/0x0840fbb527abc0e0b06a0eb47e6bb79bee0376e57d24b0ae76f4dcb70210dff7) |
| Clearing price decrypted by Zama's KMS, proof checked onchain      | [`0x764090ca…95e403`](https://testnet.bscscan.com/tx/0x764090caf10301531eb44b8b5e8b96b2b3e4dfe60afde008a7adf6afb595e403) |
| Encrypted allocations and refunds                                  | [`0x00b248d2…86a25a`](https://testnet.bscscan.com/tx/0x00b248d21875a3c11aa630aadd4d00c3aa845724efd16673b5873d264a86a25a) |
| Proceeds pulled, unwrap requested                                  | [`0x3de27439…0ff61c`](https://testnet.bscscan.com/tx/0x3de27439fc1b2206c8dc57e7bc2575d4925d89b951c220124ece4a47950ff61c) |
| Proceeds decrypted, proof checked, plain USDC in the rail          | [`0xb0e449c5…ce90af`](https://testnet.bscscan.com/tx/0xb0e449c50292e1d9d07163bb0407e378e2f658fbe9db42d798bb3344eece90af) |
| OpenFour token created, whole sale bought, PancakeSwap pool opened | [`0xbdd24696…d6e424`](https://testnet.bscscan.com/tx/0xbdd246962329946574b883b5704cc9f60dc88e1549f473f9e57551cc50d6e424) |
| Winner 1 hands in confidential tokens                              | [`0x35dc0196…5d3497`](https://testnet.bscscan.com/tx/0x35dc01965edacced7c87969c3f683e7fccf87d446eb736ce97daf84f685d3497) |
| Winner 1 receives the OpenFour token                               | [`0xc1e829ad…efdd8f`](https://testnet.bscscan.com/tx/0xc1e829ad4ecc4b964df7a26591df23c1a6c62d2fd8a0fe8db238cd4bdcefdd8f) |
| Winner 2 hands in                                                  | [`0x785bb032…3fea3c`](https://testnet.bscscan.com/tx/0x785bb03236efa9b82ee819ce478ab7c2c567aa326c1cc41bd1d99d61cf3fea3c) |
| Winner 2 receives                                                  | [`0x4f65b49c…b626bd`](https://testnet.bscscan.com/tx/0x4f65b49c35aef2db8603bb0310c0cf6d727116a098f0d91245c39d8ef2b626bd) |
| Winner 3 hands in                                                  | [`0x53afddd0…73aeb4`](https://testnet.bscscan.com/tx/0x53afddd021042c34910ff85a425174bfcd2b5ccb870d406cb4d6fd3d4d73aeb4) |
| Winner 3 receives                                                  | [`0xe0fdaaa9…c71c3f`](https://testnet.bscscan.com/tx/0xe0fdaaa932cbde7a6f9d5c3790e30b66469a02db0587641f6b30609465c71c3f) |

The script then checks the clearing price, amount sold, amount raised, each winner's final balance, that the rail keeps
no tokens and only a rounding remainder (0.059 USDC of 1,600), the pool price, and that all pool liquidity is burned.
All ten checks passed.

### What is real and what is simulated

- **Real:** Zama's FHE coprocessor, relayer and KMS on BSC testnet; OpenFour's own implementation contracts; its
  FairLaunch modules, built unmodified from its starter kit; PancakeSwap V2 testnet.
- **Our own copy:** the OpenFour proxies, registry and signer. OpenFour's developer toolkit deploys a developer-owned
  set for testing, and this run uses one. It is **not** Four.meme's official deployment: a launch there needs their
  review and their signer.
- **Test money:** USDC and cUSDC are mocks that anyone can mint. The three bidders are our demo wallets.
- **Mocked in unit tests only:** `contracts/mocks/MockOpenFour.sol` replaces Core in `test/OpenFourRail.ts`.

### Reproduce it

```bash
npm ci && npm run judge                  # unit tests, no wallet needed
# with OpenFour's toolkit (openfour-docs/developer): npm run fork in fork-deploy, then register.js in startup
OPENFOUR_FORK=<fork-deployment.json> OPENFOUR_REG=<fairlaunch-registration.json> node scripts/bsc/openfour.mjs
```

The script resumes from chain state. Move `deployments/bscTestnet/OpenFour.json` away to start a new run.

## Path to Four.meme's official deployment

1. Four.meme registers a fixed-price preset (FairLaunch or their own) on the official registry.
2. Their signing service accepts the rail as the caller of `createToken`. No change to Core is needed.
3. Audit of the sale and the rail, then a mainnet cUSDC in place of the mock.
