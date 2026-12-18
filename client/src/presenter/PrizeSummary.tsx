// client/src/presenter/PrizeSummary.tsx
// Everyone who won one prize, on one screen, large enough to read from the back of the hall: for the group photo
// with the winners standing in front of the wall. Opened and closed from /admin.
import { useState } from "react";
import { isDeadPicture, unitOf, winnerName, type Winner } from "../shared/api";

export function PrizeSummary({
  winners,
  prizeName,
  prizeImg,
  prizeIndex,
}: {
  winners: Winner[];
  prizeName: string;
  prizeImg: string;
  prizeIndex?: number;
}) {
  const [imgOk, setImgOk] = useState(false);
  const n = winners.length;
  // as few columns as read well, so the names stay as large as possible
  const cols = n <= 5 ? 1 : n <= 10 ? 2 : n <= 18 ? 3 : 4;
  const rows = Math.max(1, Math.ceil(n / cols));
  // a name's height: the rows share about 55% of the wall
  const size = `min(${cols === 1 ? 6.4 : 5.4}vh, ${(55 / rows).toFixed(2)}vh, ${(15 / cols).toFixed(2)}vw)`;

  return (
    <div className="pr-sum" role="status">
      <div className="pr-win-rays" aria-hidden />

      <header className="pr-sum-head">
        {prizeImg && (
          <img
            key={prizeImg}
            className="pr-sum-img"
            src={prizeImg}
            alt=""
            hidden={!imgOk}
            onLoad={(e) => setImgOk(!isDeadPicture(e.currentTarget))}
            onError={() => setImgOk(false)}
          />
        )}
        <div>
          <p className="pr-sum-kicker">
            ขอแสดงความยินดีกับผู้โชคดี{typeof prizeIndex === "number" ? `  ·  รางวัลที่ ${prizeIndex}` : ""}
          </p>
          <h2 className="pr-sum-prize">
            <span className="pr-gold">{prizeName}</span>
          </h2>
        </div>
      </header>

      <ol className="pr-sum-list" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, auto))`, fontSize: size }}>
        {winners.map((w, i) => {
          const unit = unitOf(w);
          return (
            <li key={`${i}-${w.participant_id || w.name}`} style={{ animationDelay: `${0.15 + i * 0.05}s` }}>
              <b>{i + 1}</b>
              <span className="pr-sum-name">{winnerName(w)}</span>
              {unit && <small>{unit}</small>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
