import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Contract, Interface } from "ethers";
import {
  CUSDC,
  EXPLORER,
  OFFICIAL_SELLER,
  Phase,
  chainNow,
  connectWallet,
  cusdc,
  cusdcRead,
  deploySale,
  fmt,
  listSales,
  loadBids,
  loadSale,
  priceAt,
  readProvider,
  sale as saleContract,
  saleAbi,
  sendTx,
  short,
  tokenAbi,
  usd,
  usdc,
  type PublicBid,
  type SaleInfo,
  type Wallet,
} from "./chain";
import { decrypt, encryptBid, revealClearing } from "./fhe";
import { Bot } from "./Bot";
import { forgetGuest, guestReady, savedGuest, startGuest } from "./guest";
import { GuillocheDefs, Ladder } from "./Ladder";
import { Launch } from "./Launch";

const FAUCET = 10_000_000_000n; // 10,000 cUSDC

type Mine = Record<number, { step: number; qty: bigint; paid: bigint; allocation?: bigint; refund?: bigint }>;

function useNow(offset: number) {
  const [t, setT] = useState(() => Math.floor(Date.now() / 1000) + offset);
  useEffect(() => {
    const id = setInterval(() => setT(Math.floor(Date.now() / 1000) + offset), 1000);
    return () => clearInterval(id);
  }, [offset]);
  return t;
}

function left(sec: number) {
  if (sec <= 0) return "ended";
  const d = Math.floor(sec / 86400),
    h = Math.floor((sec % 86400) / 3600),
    m = Math.floor((sec % 3600) / 60),
    s = sec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

const phaseName = (s: SaleInfo, now: number) =>
  s.phase === Phase.Bidding
    ? now < s.endTime
      ? "Open for bids"
      : "Bidding ended"
    : s.phase === Phase.Closing
      ? "Closed, price not revealed yet"
      : s.phase === Phase.Allocating
        ? "Price revealed, delivering tokens"
        : "Finished";

export default function App() {
  const [wallet, setWallet] = useState<Wallet | null>(savedGuest);
  const [canTry, setCanTry] = useState(false);
  const [sales, setSales] = useState<SaleInfo[]>([]);
  const [addr, setAddr] = useState<string>(() => new URLSearchParams(location.search).get("sale") ?? "");
  const [info, setInfo] = useState<SaleInfo | null>(null);
  const [bids, setBids] = useState<PublicBid[]>([]);
  const [offset, setOffset] = useState(0);
  const now = useNow(offset);
  const [step, setStep] = useState(3);
  const [qty, setQty] = useState("10000");
  const [mine, setMine] = useState<Mine>({});
  const [cash, setCash] = useState<bigint | null>(null);
  const [held, setHeld] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string; link?: string } | null>(null);
  const [showLaunch, setShowLaunch] = useState(false);
  const [withdrawn, setWithdrawn] = useState<string | null>(null);
  const loading = useRef(false);

  useEffect(() => {
    guestReady().then(setCanTry);
  }, []);

  // ---- data
  const refreshSales = useCallback(async () => {
    const list = await listSales();
    const infos = (await Promise.allSettled(list.map(loadSale)))
      .filter((r): r is PromiseFulfilledResult<SaleInfo> => r.status === "fulfilled")
      .map((r) => r.value);
    setSales(infos);
    return infos;
  }, []);

  const refresh = useCallback(async () => {
    if (!addr || loading.current) return;
    loading.current = true;
    try {
      const [s, t] = await Promise.all([loadSale(addr), chainNow()]);
      setOffset(t - Math.floor(Date.now() / 1000));
      setInfo(s);
      setBids(await loadBids(addr, s.bidCount));
      refreshSales().catch(() => undefined); // keep the picker's statuses current
    } catch (e) {
      setNote({ kind: "err", text: (e as Error).message });
    } finally {
      loading.current = false;
    }
  }, [addr]);

  useEffect(() => {
    refreshSales()
      .then((infos) => {
        if (addr || infos.length === 0) return;
        const open = infos.find(
          (s) => s.seller.toLowerCase() === OFFICIAL_SELLER.toLowerCase() && s.phase === Phase.Bidding,
        );
        setAddr((open ?? infos[0]).address);
      })
      .catch((e) => setNote({ kind: "err", text: `Could not load sales: ${(e as Error).message}` }));
  }, [refreshSales, addr]);

  useEffect(() => {
    if (!addr) return;
    const u = new URL(location.href);
    u.searchParams.set("sale", addr);
    history.replaceState(null, "", u);
    setInfo(null);
    setBids([]);
    setMine({});
    setHeld(null);
    refresh();
    const id = setInterval(refresh, 12_000);
    return () => clearInterval(id);
  }, [addr, refresh]);

  // ---- actions
  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label);
    setNote(null);
    try {
      const msg = await fn();
      if (msg) setNote({ kind: "ok", text: msg });
      await refresh();
    } catch (e) {
      const err = e as { shortMessage?: string; message?: string; code?: string };
      const text =
        err.code === "ACTION_REJECTED"
          ? "You cancelled the request in your wallet."
          : err.code === "INSUFFICIENT_FUNDS"
            ? `Not enough tBNB for gas.${wallet?.guest ? " The test wallet only covers a couple of bids: connect your own wallet to go on." : ""}`
          : err.shortMessage || err.message || String(e);
      setNote({ kind: "err", text });
    } finally {
      setBusy(null);
    }
  }

  async function needWallet(): Promise<Wallet> {
    if (wallet) return wallet;
    const w = await connectWallet();
    setWallet(w);
    return w;
  }

  const connect = () => run("Connecting", async () => void (await needWallet()));

  const tryIt = () => {
    document.getElementById("bid")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return run("Making you a test wallet with gas and 10,000 test cUSDC", async () => {
      const w = await startGuest();
      setWallet(w);
      setCash(FAUCET); // exactly what was just wrapped for this new address
      setHeld(0n);
      setMine({});
      // land on a sale that takes bids
      if (!info || info.phase !== Phase.Bidding || now >= info.endTime) {
        const open = sales.find((s) => s.phase === Phase.Bidding && now < s.endTime);
        if (open) setAddr(open.address);
      }
      return "Your test wallet is ready. Pick a price on the ladder and place a sealed bid.";
    });
  };

  const useOwnWallet = () =>
    run("Connecting", async () => {
      const w = await connectWallet();
      forgetGuest();
      setWallet(w);
      setCash(null);
      setHeld(null);
      setMine({});
    });

  const faucet = () =>
    run("Getting test cUSDC", async () => {
      const w = await needWallet();
      setBusy("Minting 10,000 test USDC (1 of 3)");
      await sendTx(usdc(w).mint(w.address, FAUCET));
      setBusy("Approving the cUSDC wrapper (2 of 3)");
      await sendTx(usdc(w).approve(CUSDC, FAUCET));
      setBusy("Wrapping into confidential cUSDC (3 of 3)");
      await sendTx(cusdc(w).wrap(w.address, FAUCET));
      setCash(null);
      return "You have 10,000 more test cUSDC. The amount is encrypted: use Show balance to see it.";
    });

  const showCash = () =>
    run("Decrypting your balance", async () => {
      const w = await needWallet();
      if (!info) return;
      const h = String(await cusdcRead.confidentialBalanceOf(w.address));
      const tok = new Contract(info.token, tokenAbi, readProvider);
      const ht = String(await tok.confidentialBalanceOf(w.address));
      const clear = await decrypt(w.signer, info.address, info.token, [
        { handle: h, contractAddress: CUSDC },
        { handle: ht, contractAddress: info.token },
      ]);
      setCash(clear[h]);
      setHeld(clear[ht]);
    });

  const placeBid = () =>
    run("Placing your bid", async () => {
      const w = await needWallet();
      if (!info) return;
      const q = BigInt(qty || "0");
      if (q <= 0n) throw new Error("Enter how many tokens you want.");
      if (q > info.supply) throw new Error(`At most ${fmt(info.supply)} ${info.tokenSymbol} are for sale.`);
      const deposit = q * priceAt(info, step);
      if (cash !== null && cash < deposit)
        throw new Error(
          `Your deposit is ${usd(deposit)} cUSDC but your balance is ${usd(cash)}. Get test cUSDC first.`,
        );
      const c = cusdc(w);
      if (!(await cusdcRead.isOperator(w.address, info.address))) {
        setBusy("Allowing this sale to take your deposit (1 of 3)");
        await sendTx(c.setOperator(info.address, info.endTime + 30 * 86400));
      }
      setBusy("Encrypting your bid in this browser (2 of 3)");
      const enc = await encryptBid(info.address, w.address, step, q);
      setBusy("Sending your sealed bid (3 of 3)");
      const r = await sendTx(saleContract(info.address, w).bid(enc.step, enc.qty, enc.proof));
      // our bid's index comes from the BidPlaced event, not from a count read earlier (others may bid at the same time)
      const iface = new Interface(saleAbi);
      const ev = r.logs
        .filter((l) => l.address.toLowerCase() === info.address.toLowerCase())
        .map((l) => {
          try {
            return iface.parseLog(l);
          } catch {
            return null;
          }
        })
        .find((x) => x?.name === "BidPlaced");
      if (ev) setMine((m) => ({ ...m, [Number(ev.args.index)]: { step, qty: q, paid: deposit } }));
      setCash((v) => (v === null ? v : v - deposit));
      setNote({
        kind: "ok",
        text: `Bid placed: ${fmt(q)} ${info.tokenSymbol} at up to ${usd(priceAt(info, step))} cUSDC. Only you can read it.`,
        link: `${EXPLORER}/tx/${r.hash}`,
      });
    });

  const unseal = () =>
    run("Decrypting your bids", async () => {
      const w = await needWallet();
      if (!info) return;
      const own = bids.filter((b) => b.bidder.toLowerCase() === w.address.toLowerCase());
      if (own.length === 0) return "You have no bids in this sale yet.";
      const pairs = own.flatMap((b) => {
        const done = b.index < info.allocatedCount && info.phase >= Phase.Allocating;
        const hs = [b.step, b.qty, b.paid, ...(done ? [b.allocation, b.refund] : [])];
        return hs.map((handle) => ({ handle, contractAddress: info.address }));
      });
      const clear = await decrypt(w.signer, info.address, info.token, pairs);
      const next: Mine = {};
      for (const b of own) {
        const done = b.index < info.allocatedCount && info.phase >= Phase.Allocating;
        next[b.index] = {
          step: Number(clear[b.step]),
          qty: clear[b.qty],
          paid: clear[b.paid],
          ...(done ? { allocation: clear[b.allocation], refund: clear[b.refund] } : {}),
        };
      }
      setMine(next);
    });

  const closeSale = () =>
    run("Closing the sale", async () => {
      const w = await needWallet();
      await sendTx(saleContract(info!.address, w).close());
      return "Sale closed. Zama's network now computes the clearing price under encryption: reveal it next.";
    });

  const reveal = () =>
    run("Revealing the clearing price", async () => {
      const w = await needWallet();
      const c = new Contract(info!.address, saleAbi, readProvider);
      const handle = String(await c.clearingCountHandle());
      setBusy("Asking Zama's network to decrypt the clearing price");
      let res: { count: number; proof: string } | null = null;
      for (let i = 0; i < 10 && !res; i++) {
        try {
          res = await revealClearing(handle);
        } catch (e) {
          if (i === 9) throw e;
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
      setBusy("Publishing it with Zama's signatures");
      await sendTx(saleContract(info!.address, w).settle(res!.count, res!.proof));
      return "Clearing price revealed and verified onchain.";
    });

  const allocate = () =>
    run("Delivering tokens", async () => {
      const w = await needWallet();
      await sendTx(saleContract(info!.address, w).allocate(5));
      return "Tokens delivered and refunds sent for the next batch of bids.";
    });

  const withdraw = () =>
    run("Withdrawing proceeds", async () => {
      const w = await needWallet();
      await sendTx(saleContract(info!.address, w).withdrawProceeds());
      setWithdrawn(info!.address);
      return "Proceeds sent to you in cUSDC (encrypted).";
    });

  // ---- derived
  const myBidList = useMemo(() => Object.values(mine).map((b) => ({ step: b.step, qty: b.qty })), [mine]);
  const q = (() => {
    try {
      return BigInt(qty || "0");
    } catch {
      return 0n;
    }
  })();
  const deposit = info ? q * priceAt(info, step) : 0n;
  const isSeller = wallet && info && wallet.address.toLowerCase() === info.seller.toLowerCase();
  const won = Object.values(mine).reduce((a, b) => a + (b.allocation ?? 0n), 0n);
  const refunded = Object.values(mine).reduce((a, b) => a + (b.refund ?? 0n), 0n);
  const anyAllocated = Object.values(mine).some((b) => b.allocation !== undefined);

  return (
    <div className="page">
      <GuillocheDefs />
      <header className="top">
        <a className="brand" href="/" aria-label="HushBook home">
          <img src="/mark.svg" alt="" width="28" height="28" />
          <span>HushBook</span>
        </a>
        <button className="btn btn-quiet" onClick={wallet?.guest ? useOwnWallet : connect} disabled={!!busy}>
          {wallet && !wallet.guest ? short(wallet.address) : "Connect wallet"}
        </button>
      </header>

      <section className="intro">
        <h1>Bid in private. Everyone pays one price.</h1>
        <p>
          HushBook runs sealed-bid token sales on BNB Chain. Your price and size are encrypted in your browser with Zama
          FHE, so nobody can front-run, snipe or copy them. When bidding ends, only the clearing price is revealed.
        </p>
        <div className="intro-actions">
          {canTry && !wallet && (
            <button className="btn btn-primary" onClick={tryIt} disabled={!!busy || !info}>
              Try it now, no wallet needed
            </button>
          )}
          <a className="btn btn-quiet" href="#bot">
            Try to read someone's bid
          </a>
        </div>
      </section>

      {sales.length > 0 && (
        <nav className="sales" aria-label="Sales">
          {sales.map((s) => (
            <button
              key={s.address}
              className={`sale-pick${s.address === addr ? " is-current" : ""}`}
              onClick={() => setAddr(s.address)}
            >
              <strong>{s.tokenName}</strong>
              <span>{phaseName(s, now)}</span>
              <small>
                {s.bidCount} sealed bid{s.bidCount === 1 ? "" : "s"},{" "}
                {s.phase === Phase.Bidding && now < s.endTime ? "closes" : "closed"}{" "}
                {new Date(s.endTime * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
              </small>
              {s.seller.toLowerCase() === OFFICIAL_SELLER.toLowerCase() && <em>HushBook</em>}
            </button>
          ))}
          <button className="sale-pick sale-new" onClick={() => setShowLaunch((v) => !v)}>
            <strong>Launch a sale</strong>
            <span>Your own token, sealed bids</span>
          </button>
        </nav>
      )}

      {showLaunch && (
        <Launch
          busy={!!busy}
          onLaunch={(p) =>
            run("Launching your sale", async () => {
              const w = await needWallet();
              setBusy("Deploying your sale (1 of 2), then listing it (2 of 2)");
              const a = await deploySale(w, p);
              await refreshSales();
              setAddr(a);
              setShowLaunch(false);
              return `Your sale is live. Share this page's link so others can bid.`;
            })
          }
        />
      )}

      {!info ? (
        <p className="loading">Loading the sale from BNB Smart Chain testnet…</p>
      ) : (
        <>
          <section className="sale-head">
            <h2>
              {info.tokenName} <span className="sym">{info.tokenSymbol}</span>
            </h2>
            <dl>
              <div>
                <dt>For sale</dt>
                <dd>{fmt(info.supply)}</dd>
              </div>
              <div>
                <dt>Sealed bids</dt>
                <dd>{info.bidCount}</dd>
              </div>
              <div>
                <dt>{info.phase === Phase.Bidding && now < info.endTime ? "Bidding ends in" : "Status"}</dt>
                <dd>
                  {info.phase === Phase.Bidding && now < info.endTime ? left(info.endTime - now) : phaseName(info, now)}
                </dd>
              </div>
              <div>
                <dt>Clearing price</dt>
                <dd>{info.phase >= Phase.Allocating ? `${usd(info.clearingPrice)} cUSDC` : "Sealed"}</dd>
              </div>
            </dl>
            <a className="addr" href={`${EXPLORER}/address/${info.address}`} target="_blank" rel="noreferrer">
              Contract {short(info.address)}
            </a>
          </section>

          <div className="main">
            <section className="col-ladder" aria-labelledby="ladder-h">
              <h3 id="ladder-h">Price per token, in cUSDC</h3>
              <p className="hint">
                {info.phase === Phase.Bidding
                  ? "Pick the most you would pay. Demand at every price stays sealed, even from the seller."
                  : info.phase >= Phase.Allocating
                    ? "Only the clearing price was decrypted. Demand at every other price stays sealed forever."
                    : "Bidding is over. The clearing price is computed under encryption and revealed next."}
              </p>
              <Ladder sale={info} selected={step} onSelect={setStep} myBids={myBidList} />
            </section>

            <section className="col-bid" id="bid" aria-labelledby="bid-h">
              <div className="wallet" role="group" aria-labelledby="wallet-h">
                <div className="wallet-head">
                  <h3 id="wallet-h">{wallet?.guest ? "Your test wallet" : "Your wallet"}</h3>
                  {wallet && <span className="wallet-addr">{short(wallet.address)}</span>}
                </div>
                {wallet ? (
                  <>
                    <dl className="wallet-bal">
                      <div>
                        <dt>cUSDC</dt>
                        <dd>{cash === null ? "Encrypted" : usd(cash)}</dd>
                      </div>
                      <div>
                        <dt>{info.tokenSymbol}</dt>
                        <dd>{held === null ? "Encrypted" : fmt(held)}</dd>
                      </div>
                    </dl>
                    <div className="wallet-actions">
                      <button className="btn btn-quiet" onClick={showCash} disabled={!!busy}>
                        {cash === null ? "Show balances" : "Refresh balances"}
                      </button>
                      {info.phase === Phase.Bidding && now < info.endTime && (
                        <button className="btn btn-quiet" onClick={faucet} disabled={!!busy}>
                          Get 10,000 test cUSDC
                        </button>
                      )}
                    </div>
                    <p className="wallet-note">
                      {wallet.guest
                        ? "A throwaway test wallet, kept only in this browser. Never send real money to it."
                        : "Balances are encrypted onchain. Showing them takes one signature, no gas."}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="wallet-note">
                      {canTry
                        ? "No wallet? Get a test one with gas and 10,000 test cUSDC, in one click."
                        : "Connect a wallet on BNB Smart Chain testnet to get test cUSDC and bid."}
                    </p>
                    <div className="wallet-actions">
                      {canTry && (
                        <button className="btn btn-quiet" onClick={tryIt} disabled={!!busy}>
                          Get a test wallet
                        </button>
                      )}
                      <button className="btn btn-quiet" onClick={connect} disabled={!!busy}>
                        Connect wallet
                      </button>
                    </div>
                  </>
                )}
              </div>
              {info.phase === Phase.Bidding && now < info.endTime ? (
                <>
                  <h3 id="bid-h">Your sealed bid</h3>
                  <label className="field">
                    <span>Most you would pay</span>
                    <select value={step} onChange={(e) => setStep(Number(e.target.value))}>
                      {Array.from({ length: info.steps }, (_, s) => (
                        <option key={s} value={s}>
                          {usd(priceAt(info, s))} cUSDC per {info.tokenSymbol}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Tokens you want</span>
                    <input
                      inputMode="numeric"
                      value={qty}
                      onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))}
                      aria-describedby="deposit"
                    />
                  </label>
                  <p id="deposit" className="deposit">
                    Deposit <strong>{usd(deposit)} cUSDC</strong>. If you win you pay the clearing price, which can be
                    lower, and get the rest back. If you don't, you get it all back.
                  </p>
                  <button className="btn btn-primary" onClick={placeBid} disabled={!!busy}>
                    Place sealed bid
                  </button>
                </>
              ) : (
                <>
                  <h3 id="bid-h">Settle the sale</h3>
                  <p className="hint">Anyone can move a finished sale forward. Each step is one transaction.</p>
                  <ol className="steps">
                    <li className={info.phase > Phase.Bidding ? "done" : "now"}>
                      <span>Close bidding</span>
                      {info.phase === Phase.Bidding && (
                        <button className="btn btn-primary" onClick={closeSale} disabled={!!busy}>
                          Close sale
                        </button>
                      )}
                    </li>
                    <li className={info.phase > Phase.Closing ? "done" : info.phase === Phase.Closing ? "now" : ""}>
                      <span>Reveal the clearing price</span>
                      {info.phase === Phase.Closing && (
                        <button className="btn btn-primary" onClick={reveal} disabled={!!busy}>
                          Reveal price
                        </button>
                      )}
                    </li>
                    <li
                      className={info.phase > Phase.Allocating ? "done" : info.phase === Phase.Allocating ? "now" : ""}
                    >
                      <span>
                        Deliver tokens and refunds
                        {info.phase === Phase.Allocating && ` (${info.allocatedCount} of ${info.bidCount} bids)`}
                      </span>
                      {info.phase === Phase.Allocating && (
                        <button className="btn btn-primary" onClick={allocate} disabled={!!busy}>
                          Deliver next 5
                        </button>
                      )}
                    </li>
                  </ol>
                  {info.phase === Phase.Done && isSeller && withdrawn !== info.address && (
                    <button className="btn btn-quiet" onClick={withdraw} disabled={!!busy}>
                      Withdraw proceeds
                    </button>
                  )}
                </>
              )}

              {anyAllocated && (
                <div className="result">
                  <p>
                    You won{" "}
                    <strong>
                      {fmt(won)} {info.tokenSymbol}
                    </strong>{" "}
                    at {usd(info.clearingPrice)} cUSDC each and got <strong>{usd(refunded)} cUSDC</strong> back.
                  </p>
                </div>
              )}

              {busy && (
                <p className="status" role="status">
                  <span className="spinner" aria-hidden="true" /> {busy}…
                </p>
              )}
              {note && !busy && (
                <p className={`status status-${note.kind}`} role="status">
                  {note.text}{" "}
                  {note.link && (
                    <a href={note.link} target="_blank" rel="noreferrer">
                      View transaction
                    </a>
                  )}
                </p>
              )}
            </section>
          </div>

          <Bot key={info.address} sale={info} bids={bids} me={wallet?.address ?? null} />

          <section className="book" aria-labelledby="book-h">
            <div className="book-head">
              <h3 id="book-h">What the chain sees</h3>
              {wallet && bids.some((b) => b.bidder.toLowerCase() === wallet.address.toLowerCase()) && (
                <button className="btn btn-quiet" onClick={unseal} disabled={!!busy}>
                  Unseal my bids
                </button>
              )}
            </div>
            <p className="hint">
              Every bid is public, its contents are not: price, size and deposit are ciphertext handles that only the
              bidder can decrypt.
            </p>
            {bids.length === 0 ? (
              <p className="empty">No bids yet. Be the first: nobody will see your price.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Bid</th>
                      <th scope="col">Bidder</th>
                      <th scope="col">Price</th>
                      <th scope="col">Tokens</th>
                      <th scope="col">Deposit</th>
                      <th scope="col">Won</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bids.map((b) => {
                      const m = mine[b.index];
                      const sealed = (h: string) => <code title={h}>{h.slice(0, 10)}…</code>;
                      return (
                        <tr key={b.index} className={m ? "is-mine" : undefined}>
                          <td>{b.index + 1}</td>
                          <td>
                            <a href={`${EXPLORER}/address/${b.bidder}`} target="_blank" rel="noreferrer">
                              {short(b.bidder)}
                            </a>
                          </td>
                          <td>{m ? usd(priceAt(info, m.step)) : sealed(b.step)}</td>
                          <td>{m ? fmt(m.qty) : sealed(b.qty)}</td>
                          <td>{m ? usd(m.paid) : sealed(b.paid)}</td>
                          <td>
                            {m?.allocation !== undefined
                              ? fmt(m.allocation)
                              : b.index < info.allocatedCount
                                ? sealed(b.allocation)
                                : "–"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <footer className="foot">
        <p>
          Runs on BNB Smart Chain testnet with test tokens only. Encryption by the{" "}
          <a href="https://www.zama.org" target="_blank" rel="noreferrer">
            Zama Protocol
          </a>
          . Code on{" "}
          <a href="https://github.com/Makabeez/hushbook" target="_blank" rel="noreferrer">
            GitHub
          </a>
          .
        </p>
        <p>This project is not audited, endorsed or operated by Zama. Use at your own risk.</p>
      </footer>
    </div>
  );
}
