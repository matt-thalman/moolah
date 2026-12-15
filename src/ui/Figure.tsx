import type { CSSProperties, ReactNode } from 'react';

interface FigureProps {
  name: string;
  amount: string;
  /** Opens what's behind the amount. */
  href?: string;
  /** Whether this is the one the screen is about. */
  isMain?: boolean;
  /** A remark below the amount. */
  children?: ReactNode;
}

/** One total beside a screen's title. */
export function Figure({ name, amount, href, isMain, children }: FigureProps) {
  const content = (
    <>
      <span className="name">{name}</span>
      <strong>{amount}</strong>
    </>
  );
  return (
    <div className={isMain ? 'figure main' : 'figure'} style={isMain ? fit([amount]) : undefined}>
      {href ? <a href={href}>{content}</a> : content}
      {children && <div className="note">{children}</div>}
    </div>
  );
}

interface TotalsProps {
  figures: FigureProps[];
  role?: 'status';
}

/** The smaller totals, all in the same size. */
export function Totals({ figures, role }: TotalsProps) {
  return (
    <div className="totals" role={role} style={fit(figures.map(({ amount }) => amount))}>
      {figures.map((figure, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a name can change while its place stays
        <Figure key={index} {...figure} />
      ))}
    </div>
  );
}

/** Lets the stylesheet show long amounts smaller, so that they stay within their columns. */
function fit(amounts: string[]): CSSProperties {
  const length = Math.max(...amounts.map((amount) => amount.length), 1);
  return { '--length': length } as CSSProperties;
}
