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

A uniform-price batch auction where every bid is an encrypted `(price step, quantity)` pair:

1. **Bid.** The buyer encrypts price and size in the browser. The contract adds the bid to an **encrypted demand
   curve**: for every price step `t`, `demand[t]` is the total quantity bid at price `t` or higher. Nothing about the
   bid is readable onchain.
2. **Close.** The contract counts, under FHE, how many price steps have `demand[t] >= supply`. Because demand only falls
   as the price rises, that count _is_ the clearing price.
3. **Reveal.** Only that count is made publicly decryptable, and the result is accepted onchain only with Zama KMS
   signatures (`FHE.checkSignatures`).

Each bid touches every price step once, so the cost of a bid does not depend on how many people bid, and closing the
sale costs the same with 10 bidders or 10,000.

### What stays encrypted, and who can decrypt it

| Data                            | Visibility                        |
| ------------------------------- | --------------------------------- |
| Each bid's price and quantity   | Only the bidder                   |
| The demand curve                | Nobody, ever                      |
| Clearing price                  | Public, after close, KMS-verified |
| Allocations and payments (next) | Only their owner                  |

## Measured cost (Zama FHEVM mock)

| Price steps | HCU per bid | HCU to close | Per-tx limit |
| ----------- | ----------- | ------------ | ------------ |
| 8           | 2,152,032   | 2,072,064    | 20,000,000   |
| 16          | 4,304,032   | 4,144,064    | 20,000,000   |
| 32          | 8,608,032   | 8,288,064    | 20,000,000   |

Every test also checks the encrypted clearing price against a plain calculation of the same bids.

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
- [ ] Confidential payment in cUSDC (ERC-7984) and encrypted allocations, refunds
- [ ] Deploy on BNB Smart Chain testnet
- [ ] Web app
- [ ] Demo video and X thread

## License

BSD-3-Clause-Clear
