import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Category, CategoryKind, Rule } from '../core/classify.ts';
import { CategoryPicker } from './CategoryPicker.tsx';
import { addCategory, deleteRule, getRules, messageFor, saveRule } from './client.ts';
import { announce, replaceLostFocus } from './focus.ts';

interface Props {
  categories: Category[];
  onCategoriesChange: () => Promise<void>;
}

export function Rules({ categories, onCategoriesChange }: Props) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [problem, setProblem] = useState<string>();
  const [text, setText] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);

  const attempt = useCallback(async (work?: () => Promise<void>, done?: string) => {
    try {
      await work?.();
      const loaded = await getRules();
      flushSync(() => setRules(loaded));
      setProblem(undefined);
      if (done) {
        announce(done);
        replaceLostFocus(() => heading.current);
      }
    } catch (error) {
      setProblem(messageFor(error));
    }
  }, []);

  useEffect(() => {
    void attempt();
  }, [attempt]);

  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!categoryId) return;
    void attempt(async () => {
      await saveRule(text, categoryId);
      setText('');
      setCategoryId(null);
    }, `Added the rule for ${text}.`);
  };

  return (
    <>
      <section className="section">
        <h2 ref={heading} tabIndex={-1}>
          Category rules
        </h2>
        <p>A rule sets the category of every transaction that contains its text.</p>
        {rules.length > 0 && (
          <ul className="lines">
            {rules.map((rule) => (
              <li key={rule.id}>
                <span>
                  {rule.text}
                  <small>{names.get(rule.categoryId)}</small>
                </span>
                <button
                  type="button"
                  className="link-button"
                  aria-label={`Remove the rule for ${rule.text}`}
                  onClick={() =>
                    attempt(() => deleteRule(rule.id), `Removed the rule for ${rule.text}.`)
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add}>
          <label>
            Text to look for
            <input
              required
              minLength={2}
              maxLength={200}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the picker is one */}
          <label>
            Category
            <CategoryPicker
              categories={categories}
              value={categoryId}
              placeholder="Choose a category"
              label="Category for the rule"
              onChange={setCategoryId}
            />
          </label>
          <button type="submit" className="primary" disabled={!categoryId}>
            Add rule
          </button>
        </form>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </section>
      <NewCategory onAdded={onCategoriesChange} />
    </>
  );
}

function NewCategory({ onAdded }: { onAdded: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('spending');
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();

  async function add(event: FormEvent) {
    event.preventDefault();
    try {
      await addCategory(name, kind);
      await onAdded();
      setMessage({ text: `Added ${name.trim()}.`, failed: false });
      setName('');
    } catch (error) {
      setMessage({ text: messageFor(error), failed: true });
    }
  }

  return (
    <section className="section">
      <h2>New category</h2>
      <form onSubmit={add}>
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
          Counts as
          <select value={kind} onChange={(event) => setKind(event.target.value as CategoryKind)}>
            <option value="spending">Spending</option>
            <option value="income">Income</option>
            <option value="transfer">Neither (between your own accounts)</option>
          </select>
        </label>
        <button type="submit" className="primary">
          Add category
        </button>
      </form>
      {message && (
        <p className={message.failed ? 'problem' : undefined} role="status">
          {message.text}
        </p>
      )}
    </section>
  );
}
