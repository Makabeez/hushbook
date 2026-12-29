import { useState } from "react";
import { Contract } from "ethers";
import { EXPLORER, OPEN_SALE, fmt, openSaleAbi, readProvider, short, usd, type PublicBid, type SaleInfo } from "./chain";
import { snoop } from "./fhe";

type OpenBid = { bidder: string; price: bigint; quantity: bigint };
type Result = { open: OpenBid; bid: PublicBid; publicTry: string; userTry: string };

/** "Be the bot": the visitor really tries to read a stranger's bid, in an ordinary sale and in this one. Every line is
 *  a live answer from the chain or from Zama's access rules; nothing here is scripted. */
export function Bot({ sale, bids, me }: { sale: SaleInfo; bids: PublicBid[]; me: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  const others = bids.filter((b) => b.bidder.toLowerCase() !== me?.toLowerCase());

  async function attack() {
    setBusy(true);
    setError("");
    setRes(null);
    try {
      const target = others[Math.floor(Math.random() * others.length)];
      const c = new Contract(OPEN_SALE, openSaleAbi, readProvider);
      const n = Number(await c.bidCount());
      const [open, tries] = await Promise.all([
        c.bids(Math.floor(Math.random() * n)),
        snoop(target.step, sale.address),
      ]);
      setRes({ open: { bidder: open[0], price: open[1], quantity: open[2] }, bid: target, ...tries });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="bot" id="bot" aria-labelledby="bot-h">
      <div className="bot-head">
        <div>
          <h2 id="bot-h">Be the bot</h2>
          <p className="hint">
            Bots win token sales by reading your bid before it counts. Try it yourself: pick a stranger's bid and read
            it, first in an ordinary sale, then in this one.
          </p>
        </div>
        <button className="btn btn-primary" onClick={attack} disabled={busy || others.length === 0}>
          {busy ? "Reading…" : res ? "Try another bid" : "Read a stranger's bid"}
        </button>
      </div>
      {others.length === 0 && <p className="empty">This sale has no bids from other people yet. Pick another sale.</p>}
      {error && (
        <p className="status status-err" role="status">
          The attempt did not finish: {error}
        </p>
      )}
      {res && (
        <div className="bot-grid" role="status">
          <div className="bot-side">
            <h3>Ordinary sale</h3>
            <p className="bot-verdict">You read it.</p>
            <dl>
              <div>
                <dt>Bidder</dt>
                <dd>{short(res.open.bidder)}</dd>
              </div>
              <div>
                <dt>Price</dt>
                <dd>{usd(res.open.price)}</dd>
              </div>
              <div>
                <dt>Tokens</dt>
                <dd>{fmt(res.open.quantity)}</dd>
              </div>
            </dl>
            <p className="hint">
              Now you can bid {usd(res.open.price + 10_000n)} and take the tokens first.{" "}
              <a href={`${EXPLORER}/address/${OPEN_SALE}`} target="_blank" rel="noreferrer">
                See the contract
              </a>
              , built for this comparison.
            </p>
          </div>
          <div className="bot-side bot-sealed">
            <h3>HushBook, bid {res.bid.index + 1}</h3>
            <p className="bot-verdict">You got nothing.</p>
            <dl>
              <div>
                <dt>Bidder</dt>
                <dd>{short(res.bid.bidder)}</dd>
              </div>
              <div>
                <dt>Price</dt>
                <dd>
                  <code title={res.bid.step}>{res.bid.step.slice(0, 12)}…</code>
                </dd>
              </div>
              <div>
                <dt>Tokens</dt>
                <dd>
                  <code title={res.bid.qty}>{res.bid.qty.slice(0, 12)}…</code>
                </dd>
              </div>
            </dl>
            <ul className="bot-log">
              <li>
                Asked for it to be made public: <strong>refused</strong>
                <code>{res.publicTry}</code>
              </li>
              <li>
                Signed a request to decrypt it: <strong>refused</strong>
                <code>{res.userTry}</code>
              </li>
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
