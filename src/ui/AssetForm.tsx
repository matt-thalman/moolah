import { type FormEvent, useState } from 'react';
import type { AssetKind } from '../core/api.ts';
import { parseMoney } from '../core/money.ts';
import { addAsset, messageFor } from './client.ts';

export const AMOUNT_HELP = 'Enter the amount as a number, such as 1,234.56.';

interface Props {
  today: string;
  onAdded: () => Promise<void>;
  onCancel: () => void;
}

/** Adds something that has no connection, such as a home or a loan from a friend. */
export function AssetForm({ today, onAdded, onCancel }: Props) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AssetKind>('property');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [problem, setProblem] = useState<string>();
  const [working, setWorking] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cents = parseMoney(amount);
    if (cents === undefined) {
      setProblem(AMOUNT_HELP);
      return;
    }
    setWorking(true);
    try {
      await addAsset({ name, kind, date, cents: kind === 'debt' ? 0 - cents : cents });
      await onAdded();
    } catch (error) {
      setProblem(messageFor(error));
      setWorking(false);
    }
  }

  return (
    <form className="card narrow asset-form" onSubmit={submit}>
      <h2>Add property or debt</h2>
      <p>For anything you can't connect. Update its value whenever you like.</p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <label>
        Type
        <select value={kind} onChange={(event) => setKind(event.target.value as AssetKind)}>
          <option value="property">Property</option>
          <option value="vehicle">Vehicle</option>
          <option value="other">Something else you own</option>
          <option value="debt">Something you owe</option>
        </select>
      </label>
      <label>
        Name
        <input
          required
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        {kind === 'debt' ? 'Amount owed' : 'Value'}
        <input
          required
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </label>
      <label>
        As of
        <input
          type="date"
          required
          max={today}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </label>
      <div className="actions">
        <button type="submit" className="primary" disabled={working}>
          Add
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
