import type { ReactNode } from 'react';

interface Props {
  amount: string;
  name: ReactNode;
  details?: ReactNode;
  /** Opens what's behind the amount. */
  href?: string;
  /** Shows the amount in proportion to the largest one in the list. */
  bar?: { color: 'income' | 'spending'; cents: number; largest: number };
}

/** A line of a `rows` list. The amount comes first, like the time in a timetable. */
export function AmountRow({ amount, name, details, href, bar }: Props) {
  const content = (
    <>
      <span className="amount">{amount}</span>
      <span className="name">{name}</span>
      {details && <small>{details}</small>}
      {bar && (
        <span className="share">
          <span
            className={`bar ${bar.color}`}
            style={{ width: `${(Math.max(bar.cents, 0) / bar.largest) * 100}%` }}
          />
        </span>
      )}
    </>
  );
  return <li>{href ? <a href={href}>{content}</a> : <div>{content}</div>}</li>;
}
