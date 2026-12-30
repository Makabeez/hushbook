# Stress test on BNB Smart Chain testnet

**These 25 bidders are our own test wallets, not users.** The sale is named "Stress Test" in the app for the same
reason.

The script [`scripts/bsc/stress.mjs`](../scripts/bsc/stress.mjs) picks 25 random bids, works out the result with
ordinary arithmetic, then compares it with what the encrypted auction did on the public chain.

| Check                                                                           | Result                                                                                  |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Clearing price                                                                  | 0.10 cUSDC, as predicted                                                                |
| Wallets with exactly the right tokens and refund                                | 25 of 25                                                                                |
| Winners, including bids at the margin filled in part or not at all as predicted | 21                                                                                      |
| Bidders who bid more than they could pay                                        | 2, both counted as zero and lost nothing                                                |
| Tokens sold                                                                     | 100,000 of 100,000                                                                      |
| Attempts to read a sealed price or size afterwards                              | 50, all refused                                                                         |
| Gas per bid                                                                     | 1.72M to 1.73M, the same for the first bid and the last                                 |
| Settlement                                                                      | by the public keeper: started 56 seconds after bidding ended, finished 35 seconds later |

Sale:
[`0x7Ff74c86095015846BD6632a841570421788aA33`](https://testnet.bscscan.com/address/0x7Ff74c86095015846BD6632a841570421788aA33)

Run it yourself (needs the test wallets of `scripts/bsc/common.mjs` to hold a little tBNB):

```bash
node scripts/bsc/stress.mjs 25 10 7   # bidders, minutes, random seed
```
