# HushBook

**Sealed-bid token sales on BNB Chain.** Bids stay encrypted with Zama FHE, so nobody can front-run, snipe or copy them.
When the sale closes, the contract computes the clearing price under encryption and reveals only that one number.

> [!WARNING] This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Try it: [hushbook.vercel.app](https://hushbook.vercel.app)** (BNB Smart Chain testnet, any browser wallet). Get test
cUSDC in one click, place a sealed bid, or launch your own sealed-bid token sale.

**Watch the demo (2:17): [youtu.be/rXSF1H63-HQ](https://youtu.be/rXSF1H63-HQ)**

> Built for the **BNB Chain Privacy Hackathon**, Zama and Four.meme tracks (BNB Smart Chain testnet).

## The problem

On BNB Chain every token sale and launch is a race. Bots read pending bids, snipe allocations and front-run buyers, so
the price is set by whoever sees the order flow first, not by real demand.

## How HushBook works

A uniform-price batch auction. Every bid is an encrypted `(price step, quantity)` pair, paid up front in a confidential
dollar (ERC-7984, e.g. cUSDC).

1. **Bid.** The buyer encrypts price and size in the browser and lets the sale pull the deposit (`quantity × price`)
   from their confidential balance. Confidential transfers are all-or-nothing, so a bid whose deposit cannot be paid
   silently counts as zero: nobody can fake demand. The bid is added to an **encrypted demand curve**: for every price
   step `s`, `demand[s]` is the total quantity bid at step `s` or higher.
2. **Close.** After the deadline anyone can close. The contract counts, under FHE, how many price steps have
   `demand[s] >= supply`. Because demand only falls as the price rises, that count _is_ the clearing price.
3. **Reveal.** Only that count is made publicly decryptable, and it is accepted onchain only with Zama KMS signatures
   (`FHE.checkSignatures`).
4. **Allocate.** Anyone can process the bids in batches. Bids above the clearing price are filled in full; bids exactly
   at it share what is left, in bid order; bids below get nothing. Every winner pays the **same clearing price**: the
   contract mints their tokens (a confidential `LaunchToken`) and refunds the rest of the deposit, all encrypted. If the
   sale is undersubscribed it clears at the base price and everyone is filled.
5. **Proceeds.** The seller withdraws the encrypted proceeds. Unsold tokens are simply never minted.

Each bid touches every price step once, so the cost of a bid does not depend on how many people bid, and closing the
sale costs the same with 10 bidders or 10,000.

### What stays encrypted, and who can decrypt it

| Data                                    | Visibility                                |
| --------------------------------------- | ----------------------------------------- |
| Each bid's price, quantity and deposit  | Only the bidder                           |
| The demand curve                        | Nobody, ever                              |
| Each allocation and refund              | Only the bidder                           |
| Total tokens sold, seller proceeds      | Only the seller (proceeds)                |
| Clearing price                          | Public, after close, KMS-verified         |
| Who bid, how many bids, sale parameters | Public (addresses and timing are onchain) |

## Live on BNB Smart Chain testnet

| Contract                                                | Address (chain 97)                                                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| HushBookSale, open public sale (bids until 31 Jan 2027) | [`0xA46a45144866c332E6911e186532C4a138b4b3A3`](https://testnet.bscscan.com/address/0xA46a45144866c332E6911e186532C4a138b4b3A3) |
| SaleDirectory (sales shown in the app)                  | [`0x8E6aA22759804DaBa5a581C137FBDD42cf5f5fAC`](https://testnet.bscscan.com/address/0x8E6aA22759804DaBa5a581C137FBDD42cf5f5fAC) |
| HushBookSale (end-to-end run)                           | [`0x27d4afF58F2EE84b1f07dF7F1C5BA362308df3f1`](https://testnet.bscscan.com/address/0x27d4afF58F2EE84b1f07dF7F1C5BA362308df3f1) |
| LaunchToken HUSH (confidential)                         | [`0xe4fc037B788aab218902b075aB330F350c4549D4`](https://testnet.bscscan.com/address/0xe4fc037B788aab218902b075aB330F350c4549D4) |
| Payment: Zama cUSDCMock (ERC-7984)                      | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |

A full sale ran on BSC testnet with Zama's real coprocessor, relayer and KMS: three encrypted bids, close, clearing
count decrypted by the KMS and verified onchain, allocation, refunds and proceeds. Every bidder's token and cUSDC
balance and the seller's proceeds were then decrypted and matched a plain-text calculation to the unit. Full log with
transaction hashes: [docs/e2e-bsc-testnet.md](docs/e2e-bsc-testnet.md).

| Transaction                      | Gas on BSC testnet |
| -------------------------------- | ------------------ |
| Deploy sale (+ its LaunchToken)  | 4,524,592          |
| Encrypted bid (incl. cUSDC pull) | ~1,725,000         |
| Close                            | 593,397            |
| Settle (KMS proof check)         | 506,141            |
| Allocate (3 bids)                | 2,721,181          |
| Withdraw proceeds                | 458,280            |

At 0.1 gwei a bid costs about 0.00017 tBNB.

## Web app

[hushbook.vercel.app](https://hushbook.vercel.app) ([`frontend/`](frontend)): Vite + React + ethers, with Zama's relayer
SDK running in the browser.

- **Bid.** Pick a price on the ladder and a quantity. The app encrypts both in your browser, lets the sale take the
  deposit from your cUSDC, and sends the sealed bid. "Get 10,000 test cUSDC" mints and wraps test dollars.
- **See what the chain sees.** Every bid is listed with its ciphertext handles. "Unseal my bids" decrypts yours only
  (one gasless signature, valid for a day).
- **Settle.** After the deadline anyone can close the sale, reveal the clearing price (Zama KMS decryption plus proof,
  checked onchain), and deliver tokens and refunds in batches. The seller withdraws the proceeds.
- **Launch a sale.** Deploy your own sale from your wallet with a new confidential token, minted only to winners.

The whole flow was run through the deployed UI in headless Chrome with a test wallet: launch a sale, get cUSDC, two
bids, close, reveal, deliver, withdraw, unseal. Every decrypted value matched the plain-text calculation.

## Try it in a minute

- **Try it now, no wallet needed.** The app makes a throwaway test wallet in your browser and one transaction
  ([`QuickStart`](contracts/demo/QuickStart.sol)) gives it gas and 10,000 test cUSDC. Then place a real sealed bid.
- **Be the bot.** Try to read a stranger's bid. In an ordinary sale ([`OpenSale`](contracts/demo/OpenSale.sol), built
  for the comparison) you can. In HushBook, Zama's access rules refuse, and the app shows you the actual refusals.

The gas comes from a small testnet wallet behind [`frontend/api/start.js`](frontend/api/start.js), limited to 40 new
wallets an hour. If it is empty, the button disappears and a normal wallet still works.

## Launch on OpenFour (Four.meme)

A sealed sale can go straight to a launch on [OpenFour](https://github.com/four-meme-community/openfour-docs),
Four.meme's launch engine. [`OpenFourRail`](contracts/openfour/OpenFourRail.sol) is the sale's seller. It takes the
privately found price, creates the token and buys the whole sale in one transaction, so there is nothing to snipe.
OpenFour opens a PancakeSwap pool at that same price with burned liquidity, and winners swap 1 for 1.

It ran end to end on **public BSC testnet**, against our own copy of OpenFour deployed with its developer toolkit:
[launch transaction](https://testnet.bscscan.com/tx/0xbdd246962329946574b883b5704cc9f60dc88e1549f473f9e57551cc50d6e424).
Addresses, all transactions, and what is simulated: [`docs/openfour.md`](docs/openfour.md).

What is protected, from whom, and what is not: [`docs/threat-model.md`](docs/threat-model.md).

## Stress test

25 bids from our own test wallets in one sale on public BSC testnet: the clearing price, all 25 allocations and refunds
matched a plain-number prediction exactly, and the public keeper settled it in seven transactions within 91 seconds of
the close. Details: [`docs/stress-test.md`](docs/stress-test.md).

## Measured cost (Zama FHEVM mock)

| Price steps | HCU per bid | HCU to close | HCU per allocate call (5 bids) | Per-tx limit |
| ----------- | ----------- | ------------ | ------------------------------ | ------------ |
| 8           | 4,241,128   | 2,072,064    | 11,926,544                     | 20,000,000   |
| 16          | 6,393,128   | 4,144,064    | 11,926,544                     | 20,000,000   |
| 32          | 10,697,128  | 8,288,064    | 11,926,544                     | 20,000,000   |

Depth stays under 3M of the 5M limit in every case. `allocate` is capped at 5 bids per call.

## Tests

Every sale in the test suite is replayed against a plain-text implementation of the same rules, and the suite decrypts
each bidder's token and cash balance and the seller's proceeds to check them to the unit. Covered: clearing in the
middle, the clearing step split between two bids, an unfunded bid, an undersubscribed sale, out-of-range inputs, several
bids from one address, pseudo-random sales, phase and role checks, and the 64-bit overflow guard. The suite was also
checked against deliberately broken versions of the contract (no cap at the margin, no refund, unfunded bids counted,
clearing off by one, paying the bid price): each one fails it.

## Run it

```bash
npm ci
npm run judge   # compile + tests on Zama's local mock (no wallet, no RPC)
```

On BNB Smart Chain testnet (needs a funded mnemonic in `$MNEMONIC` or `npx hardhat vars set MNEMONIC`; index 0 deploys
and keeps the sale moving, indexes 1-3 bid):

```bash
npm run compile
node scripts/bsc/deploy.mjs mysale 0.2   # tag, bidding window in hours
node scripts/bsc/e2e.mjs mysale          # fund bidders with test cUSDC, bid, close, decrypt, settle, allocate, verify
node scripts/bsc/check-relayer.mjs mysale  # relayer smoke test on a finished sale, sends no transaction
```

`node scripts/bsc/keeper.mjs` is an optional keeper that finishes every listed sale on its own once bidding ends. It has
no special rights and uses its own low-value key; anyone can do the same steps from the app.

Zama's Hardhat plugin only targets its own networks, so the BSC scripts use ethers and Zama's relayer SDK directly, with
the chain 97 config in [`scripts/bsc/common.mjs`](scripts/bsc/common.mjs).

## Networks

`contracts/HushBookConfig.sol` points FHE at Zama's BNB Smart Chain testnet contracts (chain 97) and at Zama's standard
config everywhere else, so the same contract runs on the local mock and on BSC testnet.

## Status

- [x] Encrypted demand curve, clearing price under FHE, KMS-verified reveal, tests with HCU limits
- [x] Confidential deposits (ERC-7984), encrypted allocations at one clearing price, refunds, seller proceeds
- [x] Deploy on BNB Smart Chain testnet, full sale run end to end with real FHE
- [x] Web app with in-browser encryption, settlement and sale launch
- [x] Demo video
- [x] OpenFour launch rail, run end to end on BNB Smart Chain testnet
- [ ] Emergency exit if decryption never arrives, audit

## License

BSD-3-Clause-Clear
