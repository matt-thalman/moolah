import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** Says something to a screen reader, for a change that it would otherwise not notice. */
export function announce(message: string): void {
  const region = document.getElementById('announcements');
  if (!region) return;
  // Emptied first, because the same words twice in a row would not be read again.
  region.textContent = '';
  setTimeout(() => {
    region.textContent = message;
  }, 100);
}

/** Focuses the screen itself, so that the next Tab continues from its start. */
export function focusScreen(): void {
  document.querySelector('main')?.focus({ preventScroll: true });
}

/**
 * Focuses what `find` returns, or the screen, but only if the focused control has just gone. If the
 * user has already moved on to something else, that keeps the focus.
 */
export function replaceLostFocus(find: () => HTMLElement | null | undefined): void {
  const focused = document.activeElement;
  if (focused && focused !== document.body) return;
  const next = find();
  if (next) next.focus();
  else focusScreen();
}

/**
 * Replaces a button with a question, and moves the focus along. Put `button` on the button, and
 * `question` on the text of the question with a `tabIndex` of -1.
 */
export function useQuestion<Question extends HTMLElement = HTMLParagraphElement>() {
  const [isAsking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const question = useRef<Question>(null);
  return {
    isAsking,
    button,
    question,
    ask() {
      flushSync(() => setAsking(true));
      question.current?.focus();
    },
    cancel() {
      flushSync(() => setAsking(false));
      button.current?.focus();
    },
    /** For when the answer was yes. */
    finish() {
      flushSync(() => setAsking(false));
      focusScreen();
    },
  };
}
