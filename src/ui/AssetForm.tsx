import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { AssetKind } from '../core/api.ts';
import { parseMoney } from '../core/money.ts';
import { addAsset, messageFor } from './client.ts';
import { MoneyField } from './MoneyField.tsx';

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
  const heading = useRef<HTMLHeadingElement>(null);

  // The form opens above the button that was just used.
  useEffect(() => heading.current?.focus(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cents = parseMoney(amount);
    if (cents === undefined) return;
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
    <form className="section narrow" onSubmit={submit}>
      <h2 ref={heading} tabIndex={-1}>
        Add property or debt
      </h2>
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
      <MoneyField
        label={kind === 'debt' ? 'Amount owed' : 'Value'}
        value={amount}
        onChange={setAmount}
      />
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
