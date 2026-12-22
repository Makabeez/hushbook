# End-to-end run on BNB Smart Chain testnet

Output of `node scripts/bsc/e2e.mjs e2e` on 2026-12-22 (real Zama FHE coprocessor, relayer and KMS; chain 97). Every
hash below is a BSC testnet transaction: https://testnet.bscscan.com/tx/<hash>

```text
sale 0x27d4afF58F2EE84b1f07dF7F1C5BA362308df3f1 (ends 2026-12-22T15:38:04.000Z)
bidder 1 0x83998a7D6A3A881179208EDeE6a282Ea5A705e19: step 6 (0.22 cUSDC) x 400000 HUSH
  mint test USDC                     0x0d1a8a001ad71dbf8a59e2c27f5abdd6db1ff09972f3e3fd10c11233b46f1f0e  gas 52587
  approve wrapper                    0x11463575b55184e83c17ccbf2a3568845b72d6844b4b644df1105f76a749c48f  gas 46904
  wrap into cUSDC                    0x615fde447ba31c2c4fe6075e28437f95cef936736362557b137b5176bf9b3f97  gas 374973
  setOperator(sale)                  0x1f80e7605e8d60ebddde7e30082e2f716586a09fface491d22cce554a56a9fd9  gas 51210
  bid (encrypted)                    0xe0d902efc5b06810bb3e2b5f5408efea032455151b93678cd9a6ee75d0fdde7c  gas 1730778
bidder 2 0xd0C0A0EDb64c9a84711511D75655ac02a868F016: step 4 (0.18 cUSDC) x 500000 HUSH
  mint test USDC                     0x40130aad404ce67a421605d9d6e07997eb8f23208c14b3b5bf4676e297c9f4d5  gas 52587
  approve wrapper                    0x10d75a94b83d7b1bd2884d4926f5183e1e21cf59b90bec40acab124185e57aac  gas 46904
  wrap into cUSDC                    0x4a1ec80de5b84547c42d074b525555fa7b9967b3b12d381581744a8baa4287fc  gas 374973
  setOperator(sale)                  0xe076b5927d6041aaf354274660e9d2b902a79d73733627890315672acdb9ec2d  gas 51210
  bid (encrypted)                    0xaaf36a69a8138555870e8cf414266918d1de07eb700aee09f48225c69bef3856  gas 1722213
bidder 3 0xC25d14A9ecfAA54A8cC7Cf4d4fF4B20164d4D180: step 2 (0.14 cUSDC) x 300000 HUSH
  mint test USDC                     0xca2ea65963ab65643b64e80cf7571752316f31051b458f3e812f4027de2db7a6  gas 52587
  approve wrapper                    0xe0256e278e6dc123ea91af8687f42690ddb88290914e2264bd119f8517920286  gas 46904
  wrap into cUSDC                    0x0278c83a240b7d91bc576cdc2ede21666400b070f2307cdd07fb136680da80fe  gas 374973
  setOperator(sale)                  0x5351ca72bfc00d246f22809c651fd74b00aa7fcc28cee448391574b2399526e8  gas 51210
  bid (encrypted)                    0xc42e8d1060aee25b11797dddf7cb5baa1fa56455fa219231dd2cd23080528119  gas 1722225
bids on chain: 3
  close                              0xa67c0ad13c585b3f352b5741141fb647548795e4ab816914cb96522778852867  gas 593397
  clearing count decrypted by Zama KMS: 3
  settle (KMS proof checked)         0x675272308570756ab22aa9e1c7375339cfb7096000e4d7d93c1996f6301f8e78  gas 506141
clearing step 2, price 0.14 cUSDC
  allocate(5)                        0x07ad663f827134850fb90f0a5abc92ef606ae1c5497fe6be055fc536606ee8e1  gas 2721181
  withdrawProceeds                   0x07100a78fa7bd18bcdc0c90b76aa897ddc97d1efd6c4d576bad11f1a6ba7723a  gas 458280
bidder 1: HUSH 400000 (expected 400000), cUSDC 33000 (expected 33000) OK
bidder 2: HUSH 500000 (expected 500000), cUSDC 21000 (expected 21000) OK
bidder 3: HUSH 100000 (expected 100000), cUSDC 29000 (expected 29000) OK
seller proceeds 140000 cUSDC (expected 140000) OK

E2E PASSED on BNB Smart Chain testnet
```
