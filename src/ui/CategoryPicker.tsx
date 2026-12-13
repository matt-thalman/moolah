import type { Category, CategoryKind } from '../core/classify.ts';

const GROUPS: [CategoryKind, string][] = [
  ['spending', 'Spending'],
  ['income', 'Income'],
  ['transfer', 'Between your own accounts'],
];

interface Props {
  categories: Category[];
  value: string | null;
  /** Shown while nothing is chosen. */
  placeholder: string;
  label: string;
  /** Offers a way back to the automatic category. */
  canReset?: boolean;
  onChange: (categoryId: string | null) => void;
}

export function CategoryPicker(props: Props) {
  const { categories, value, placeholder, label, canReset, onChange } = props;
  return (
    <select
      className="category-picker"
      aria-label={label}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value === 'automatic' ? null : event.target.value)}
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
