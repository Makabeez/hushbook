# Privacy and threat model

HushBook is an unaudited testnet prototype. This page says what it protects, from whom, and where it does not.

## What is protected

| Data                                                 | Who can read it       |
| ---------------------------------------------------- | --------------------- |
| A bid's price, quantity, deposit, allocation, refund | The bidder            |
| Demand at each price step                            | Nobody                |
| Total proceeds of a normal sale                      | The seller            |
| Clearing price                                       | Everyone, after close |
| Bidder addresses, number and timing of bids          | Everyone, always      |

A sale launched on OpenFour makes two more things public: the **total raised** (it becomes a public pool), and the
**amount each winner swaps** into the OpenFour token. Swapping in several parts, or later, or from a fresh address,
reveals less. Losing bids and the bid price of winners stay sealed forever.

## Who we defend against

| Adversary            | What they try                                            | Outcome                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mempool or block bot | Read bids, front-run, copy                               | Bids are ciphertexts. Order matters only for ties at the clearing price.                                                                                                                              |
| Launch sniper        | Buy first on the curve                                   | The token is created and the whole sale bought in one transaction.                                                                                                                                    |
| Fake demand          | Bid without money                                        | The deposit is pulled in full or the bid counts as zero.                                                                                                                                              |
| Seller               | Read bids, change the price, keep the money              | Has no decryption rights on bids. Through the rail, the seller is a contract.                                                                                                                         |
| Rail creator         | Swap in another sale, change launch terms after the fact | Sale code is hash-checked, launch terms are computed onchain, there are no admin functions. **But** the creator picks the rail's OpenFour address, preset and code hash when deploying it: see below. |
| Anyone settling      | Report a false price or amount                           | Every decrypted value needs a KMS signature.                                                                                                                                                          |
| Donor                | Send tokens to distort the launch size                   | Size comes from the verified proceeds, never from a balance.                                                                                                                                          |

## What we trust

- **Zama's coprocessor and KMS** for confidentiality and for correct decryption. If the KMS committee colluded it could
  read bids.
- **Liveness of Zama's relayer and KMS.** If the clearing price is never decrypted, a sale stays in `Closing` and its
  deposits stay locked. **There is no emergency exit yet.** This is the most important gap before any real money.
- **OpenFour's signer and upgradeable contracts.** The signer can refuse a launch (refunds then open after 14 days), but
  cannot change its terms.
- **The payment token's issuer.** The testnet cUSDC is a mock.

## Known limitations

- **A rail is only as honest as its constructor.** Someone could deploy a rail that points at a fake OpenFour. Bidders
  should check `CORE`, `PRESET_ID`, `PAYMENT` and `SALE_CODE_HASH` on the sale's seller. The app does not check this for
  them yet; a factory with fixed values is the planned fix.
- With very few bidders the clearing price says a lot. If there is one bidder, it narrows down their bid.
- Bids exactly at the clearing price are filled in bid order, which rewards bidding early at that step.
- One person can bid from many addresses, and a creator can bid in their own sale to push the price up. Sealed bids make
  that riskier for them (they cannot see where the margin is, and may end up buying) but do not prevent it.
- Cheap empty bids cost the attacker gas but also lengthen allocation, which is processed five bids at a time.
- Bids cannot be cancelled or changed.
- The refund delay starts when proceeds are collected, so someone has to call `collect`. Anyone can.
- Rounding leaves a remainder in the rail (under 0.1% of the raise). It cannot be withdrawn by anyone.
- The app decrypts in the browser: a compromised device or a malicious copy of the site can see that user's bids.
- "Try it now, no wallet" keeps a throwaway key in the browser's storage. That is fine for test tokens and nothing else.
  Its gas wallet can be emptied by someone determined, within an hourly limit; it only holds free testnet tBNB.
- No external audit.

## How it could be misused

Sealed bids hide amounts from regulators and the public as well as from bots, and a token sale can be used for a scam
whatever the auction. What stays visible helps: addresses, sale terms, the clearing price, and for OpenFour launches the
total raised, all supply and the burned liquidity. The rail takes away the usual exit, since no person receives the
proceeds. It does not judge whether a token is worth buying. A production front end would need sanctions screening, and
operators must follow the rules on token sales where they are.

## Prior work

- Uniform-price and sealed-bid auctions are old ideas, and Zama has used FHE for sealed-bid token auctions itself. We do
  not claim to be the first.
- Built on Zama's FHEVM and Hardhat template (BSD-3-Clause-Clear) and OpenZeppelin Confidential Contracts (MIT).
- Interface structs in `contracts/openfour/IOpenFour.sol` follow OpenFour's public sources (MIT).
- New here, written during the hackathon: the encrypted cumulative demand curve sale, the web app, and the rail that
  takes a sealed result to OpenFour without a reveal phase.

## Next

1. An emergency exit that returns deposits if decryption does not arrive in time.
2. A rail factory with fixed OpenFour settings, and a check in the app.
3. Pro-rata filling at the clearing price instead of bid order.
4. An external audit, and a preset review with Four.meme.
