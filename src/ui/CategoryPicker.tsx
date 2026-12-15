import { useRef, useState } from 'react';
import type { Category, CategoryKind } from '../core/classify.ts';

/** With the list closed, any other key can change the choice without opening it. */
const OPENING_KEYS = ['Enter', ' ', 'F4'];

const GROUPS: [CategoryKind, string][] = [
  ['spending', 'Spending'],
  ['income', 'Income'],
  ['transfer', 'Between your own accounts'],
];

interface Props {
  id?: string;
  categories: Category[];
  value: string | null;
  /** Shown while nothing is chosen. */
  placeholder: string;
  label: string;
  /** Offers a way back to the automatic category. */
  canReset?: boolean;
  /**
   * Whether a choice is saved at once. With the list closed, every arrow key is a new choice, so
   * these wait for Enter or for the focus to leave. Escape goes back.
   */
  isSaved?: boolean;
  onChange: (categoryId: string | null) => void;
}

export function CategoryPicker(props: Props) {
  const { id, categories, value, placeholder, label, canReset, isSaved, onChange } = props;
  const [waiting, setWaiting] = useState<string>();
  const isStepping = useRef(false);

  const finish = (choice: string) => {
    setWaiting(undefined);
    if (choice !== (value ?? '')) onChange(choice === 'automatic' ? null : choice);
  };

  return (
    <select
      id={id}
      className="category-picker"
      aria-label={label}
      value={waiting ?? value ?? ''}
      onPointerDown={() => {
        isStepping.current = false;
      }}
      onKeyDown={(event) => {
        isStepping.current = !event.altKey && !OPENING_KEYS.includes(event.key);
        if (waiting === undefined) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(waiting);
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setWaiting(undefined);
        }
      }}
      onBlur={(event) => {
        // Still the active element if only the window lost the focus, and then nothing is decided.
        if (waiting !== undefined && document.activeElement !== event.target) finish(waiting);
      }}
      onChange={(event) => {
        if (isSaved && isStepping.current) setWaiting(event.target.value);
        else finish(event.target.value);
      }}
    >
      {value === null && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {canReset && <option value="automatic">Choose automatically</option>}
      <CategoryOptions categories={categories} />
    </select>
  );
}

export function CategoryOptions({ categories }: { categories: Category[] }) {
  return GROUPS.map(([kind, label]) => (
    <optgroup key={kind} label={label}>
      {categories
        .filter((category) => category.kind === kind)
        .map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
    </optgroup>
  ));
}
