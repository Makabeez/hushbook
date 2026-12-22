import { useState } from "react";
import { usd } from "./chain";

type Params = { name: string; symbol: string; steps: number; supply: bigint; basePrice: bigint; stepSize: bigint; minutes: number };

const STEPS = 8;
const U64 = 2n ** 64n - 1n;

function toMicros(v: string): bigint | null {
  if (!/^\d+(\.\d{0,6})?$/.test(v)) return null;
  const [i, f = ""] = v.split(".");
  return BigInt(i) * 1_000_000n + BigInt((f + "000000").slice(0, 6));
}

/** Launch your own sealed-bid sale: a new confidential token, minted only to winners. */
export function Launch({ busy, onLaunch }: { busy: boolean; onLaunch: (p: Params) => void }) {
  const [name, setName] = useState("My Launch");
  const [symbol, setSymbol] = useState("MINE");
  const [supply, setSupply] = useState("100000");
  const [base, setBase] = useState("0.10");
  const [stepSize, setStepSize] = useState("0.02");
  const [minutes, setMinutes] = useState("15");

  const b = toMicros(base);
  const s = toMicros(stepSize);
  const sup = /^\d+$/.test(supply) ? BigInt(supply) : null;
  const mins = Number(minutes);
  let error = "";
  if (!name.trim() || name.length > 40) error = "Give the token a name (up to 40 characters).";
  else if (!/^[A-Za-z0-9]{2,8}$/.test(symbol)) error = "The symbol needs 2 to 8 letters or digits.";
  else if (!sup || sup <= 0n) error = "Enter how many tokens are for sale.";
  else if (b === null || b <= 0n) error = "Enter a starting price, for example 0.10.";
  else if (s === null) error = "Enter a price step, for example 0.02.";
  else if (!(mins >= 3 && mins <= 60 * 24 * 60)) error = "Bidding can last from 3 minutes to 60 days.";
  else if (sup * (b + s * BigInt(STEPS - 1)) > U64) error = "Supply times top price is too large. Lower one of them.";

  const top = b !== null && s !== null ? b + s * BigInt(STEPS - 1) : null;

  return (
    <section className="launch" aria-labelledby="launch-h">
      <h3 id="launch-h">Launch a sale</h3>
      <p className="hint">
        Deploys a new sale from your wallet with its own confidential token. Tokens are minted only to winners, at the
        clearing price. Bids are paid in test cUSDC. About 0.0005 tBNB of gas.
      </p>
      <div className="launch-grid">
        <label className="field">
          <span>Token name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Symbol</span>
          <input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
        </label>
        <label className="field">
          <span>Tokens for sale</span>
          <input inputMode="numeric" value={supply} onChange={(e) => setSupply(e.target.value.replace(/[^0-9]/g, ""))} />
        </label>
        <label className="field">
          <span>Starting price (cUSDC)</span>
          <input inputMode="decimal" value={base} onChange={(e) => setBase(e.target.value)} />
        </label>
        <label className="field">
          <span>Price step (cUSDC)</span>
          <input inputMode="decimal" value={stepSize} onChange={(e) => setStepSize(e.target.value)} />
        </label>
        <label className="field">
          <span>Bidding lasts (minutes)</span>
          <input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/[^0-9]/g, ""))} />
        </label>
      </div>
      <p className="hint">
        {error ||
          `${STEPS} prices from ${usd(b!)} to ${usd(top!)} cUSDC. Bidding closes ${mins} minutes after the sale is deployed.`}
      </p>
      <button
        className="btn btn-primary"
        disabled={busy || !!error}
        onClick={() =>
          onLaunch({ name: name.trim(), symbol, steps: STEPS, supply: sup!, basePrice: b!, stepSize: s!, minutes: mins })
        }
      >
        Launch sale
      </button>
    </section>
  );
}
