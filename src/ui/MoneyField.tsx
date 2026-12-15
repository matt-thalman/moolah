import { parseMoney } from '../core/money.ts';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/** An amount. The browser points at the field if it can't be read as one, and won't submit it. */
export function MoneyField({ label, value, onChange }: Props) {
  const isWrong = value !== '' && parseMoney(value) === undefined;
  return (
    <label>
      {label}
      <input
        ref={(input) =>
          input?.setCustomValidity(isWrong ? 'Enter the amount as a number, such as 1,234.56.' : '')
        }
        required
        inputMode="decimal"
        placeholder="0.00"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
