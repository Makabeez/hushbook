# HushBook

**Sealed-bid token sales on BNB Chain.** Bids stay encrypted with Zama FHE, so nobody can front-run, snipe or copy them.
When the sale closes, the contract computes the clearing price under encryption and reveals only that one number.

> [!WARNING] This project is not audited, endorsed or operated by Zama. Use at your own risk.

> Built for the **BNB Chain Privacy Hackathon**, Zama track: Confidential Onchain Finance (BNB Smart Chain testnet).
> Work in progress: see [Status](#status).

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
npm run judge   # compile + tests (no wallet, no RPC)
```

## Networks

`contracts/HushBookConfig.sol` points FHE at Zama's BNB Smart Chain testnet contracts (chain 97) and at Zama's standard
config everywhere else, so the same contract runs on the local mock and on BSC testnet.

## Status

- [x] Encrypted demand curve, clearing price under FHE, KMS-verified reveal, tests with HCU limits
- [x] Confidential deposits (ERC-7984), encrypted allocations at one clearing price, refunds, seller proceeds
- [ ] Deploy on BNB Smart Chain testnet
- [ ] Web app
- [ ] Demo video and X thread

## License

BSD-3-Clause-Clear
