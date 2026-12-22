import { useMemo } from "react";
import { Phase, priceAt, usd, type SaleInfo } from "./chain";

/** Engraved wave pattern (guilloche), the way banknotes make a surface impossible to copy or read through. */
export function GuillocheDefs() {
  const paths = useMemo(() => {
    const out: string[] = [];
    for (let k = 0; k < 7; k++) {
      let d = "";
      // both factors complete whole periods over the 160px tile, so tiles join without a seam
      for (let x = 0; x <= 160; x += 2) {
        const t = (x / 160) * Math.PI * 2;
        const y = 23 + 15 * Math.sin(t * 2 + k * 0.9) * Math.cos(t + k * 0.45);
        d += `${x === 0 ? "M" : "L"}${x},${y.toFixed(2)} `;
      }
      out.push(d);
    }
    return out;
  }, []);
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
      <defs>
        <pattern id="guilloche" width="160" height="46" patternUnits="userSpaceOnUse">
          {paths.map((d, i) => (
            <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth="0.7" opacity={0.45 + (i % 3) * 0.17} />
          ))}
        </pattern>
      </defs>
    </svg>
  );
}

type Props = {
  sale: SaleInfo;
  selected: number;
  onSelect: (step: number) => void;
  myBids: { step: number; qty: bigint }[];
};

/** The price ladder: every price step of the sale, highest on top. Demand stays sealed; after close only the
 *  clearing rung is revealed. */
export function Ladder({ sale, selected, onSelect, myBids }: Props) {
  const cleared = sale.phase >= Phase.Allocating;
  const rungs = Array.from({ length: sale.steps }, (_, i) => sale.steps - 1 - i);
  const bidding = sale.phase === Phase.Bidding;
  return (
    <div className="ladder" role="radiogroup" aria-label="Price per token">
      {rungs.map((s) => {
        const mine = myBids.filter((b) => b.step === s);
        const state = !cleared ? "sealed" : s > sale.clearingStep ? "filled" : s === sale.clearingStep ? "clearing" : "out";
        return (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={selected === s}
            disabled={!bidding}
            className={`rung rung-${state}${selected === s && bidding ? " rung-selected" : ""}`}
            onClick={() => onSelect(s)}
          >
            <span className="rung-price">{usd(priceAt(sale, s))}</span>
            <span className="rung-bar">
              <svg className="rung-seal" preserveAspectRatio="none" aria-hidden="true">
                <rect width="100%" height="100%" fill="url(#guilloche)" />
              </svg>
              {state === "clearing" && <span className="rung-tag">Clearing price, paid by every winner</span>}
              {state === "filled" && <span className="rung-note">Bids here: filled in full</span>}
              {state === "out" && <span className="rung-note">Bids here: refunded</span>}
              {mine.length > 0 && (
                <span className="rung-mine">
                  Your bid{mine.length > 1 ? "s" : ""}: {mine.map((b) => Number(b.qty).toLocaleString("en-US")).join(" + ")}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
