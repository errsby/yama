import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import { AsIndexSubpage, currentIndexParent } from './IndexSubpage';
import type { IndexPageId } from './IndexPages';
import './AppDialog.css';

/**
 * In-design replacement for window.prompt / confirm / alert.
 *
 * Mount <AppDialogHost /> once per React root, then await the helpers from anywhere. In the app (inIndex) each
 * one is an Index subpage, Index › <title>, over whatever you were doing; Back or Esc cancels it. The curator
 * panel has no Index and keeps the centred dialog.
 *   const name = await promptDialog({ title: 'New category' });   // string | null
 *   if (!(await confirmDialog({ title: 'Delete track?', danger: true }))) return;
 */

interface BaseDialogOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
}

export interface PromptDialogOptions extends BaseDialogOptions {
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  /** Return an error message to keep the dialog open, or null when the value is fine. */
  validate?: (value: string) => string | null;
  /** The text may be left empty (the dialog then resolves with ''). */
  optional?: boolean;
}

export interface ChoiceDialogOptions extends BaseDialogOptions {
  choices: Array<{ value: string; label: string; hint?: string }>;
  /** An optional text box under the choices (e.g. "anything else?"). */
  textLabel?: string;
  textPlaceholder?: string;
}

export interface ConfirmDialogOptions extends BaseDialogOptions {
  cancelLabel?: string;
  danger?: boolean;
}

type DialogRequest = { id: number; parent: IndexPageId } & (
  | { kind: 'prompt'; options: PromptDialogOptions; resolve: (value: string | null) => void }
  | { kind: 'confirm'; options: ConfirmDialogOptions; resolve: (value: boolean) => void }
  | { kind: 'alert'; options: BaseDialogOptions; resolve: () => void }
  | { kind: 'choice'; options: ChoiceDialogOptions; resolve: (value: { choice: string; text: string } | null) => void }
);

let nextId = 1;
let queue: DialogRequest[] = [];
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((fn) => fn());
type NewRequest = DistributiveOmit<DialogRequest, 'parent'>;
type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
const enqueue = (request: NewRequest) => {
  // Where its Back goes: the Index page you were on when it opened
  queue = [...queue, { ...request, parent: currentIndexParent() } as DialogRequest];
  notify();
};

/** Cancels a dialog (Back, or leaving its Index subpage): the same answer as its Cancel. */
function cancelRequest(request: DialogRequest): void {
  if (!queue.some(r => r.id === request.id)) return;
  queue = queue.filter(r => r.id !== request.id);
  if (request.kind === 'prompt') request.resolve(null);
  else if (request.kind === 'choice') request.resolve(null);
  else if (request.kind === 'confirm') request.resolve(false);
  else request.resolve();
  notify();
}

/** Resolves to the trimmed text, or null when cancelled. */
export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
  return new Promise((resolve) => enqueue({ id: nextId++, kind: 'prompt', options, resolve }));
}

export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => enqueue({ id: nextId++, kind: 'confirm', options, resolve }));
}

export function alertDialog(options: BaseDialogOptions): Promise<void> {
  return new Promise((resolve) => enqueue({ id: nextId++, kind: 'alert', options, resolve }));
}

/** One of several choices, plus optional text. Resolves to null when cancelled. */
export function choiceDialog(options: ChoiceDialogOptions): Promise<{ choice: string; text: string } | null> {
  return new Promise((resolve) => enqueue({ id: nextId++, kind: 'choice', options, resolve }));
}

export const AppDialogHost: React.FC<{ inIndex?: boolean }> = ({ inIndex = false }) => {
  const [, forceRender] = useState(0);

  useEffect(() => {
    const listener = () => forceRender((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const current = queue[0];
  if (!current) return null;
  if (!inIndex) return <AppDialog key={current.id} request={current} />;
  return (
    <AsIndexSubpage key={current.id} id={`dialog-${current.id}`} open title={current.options.title} parent={current.parent} onClose={() => cancelRequest(current)}>
      <AppDialog request={current} inline />
    </AsIndexSubpage>
  );
};

const AppDialog: React.FC<{ request: DialogRequest; inline?: boolean }> = ({ request, inline = false }) => {
  const { kind, options } = request;
  const [value, setValue] = useState(
    request.kind === 'prompt' ? request.options.defaultValue || '' : ''
  );
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState('');
  const dialogRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const danger = request.kind === 'confirm' && !!request.options.danger;

  const settle = useCallback(
    (accepted: boolean, text = '') => {
      queue = queue.filter((r) => r.id !== request.id);
      if (request.kind === 'prompt') request.resolve(accepted ? text : null);
      else if (request.kind === 'choice') request.resolve(accepted ? { choice: text, text: value.trim() } : null);
      else if (request.kind === 'confirm') request.resolve(accepted);
      else request.resolve();
      notify();
    },
    [request, value]
  );

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    } else {
      confirmRef.current?.focus();
    }
    return () => previouslyFocused?.focus?.();
  }, []);

  // Keep app-wide shortcuts quiet while the dialog is up (native typing/submit still works).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        settle(false);
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>('input, textarea, button:not(:disabled)')
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (!dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [settle]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (request.kind === 'choice') {
      if (choice) settle(true, choice);
      return;
    }
    if (request.kind !== 'prompt') {
      settle(true);
      return;
    }
    const clean = value.trim();
    if (!clean && !request.options.optional) return;
    const problem = request.options.validate?.(clean) || null;
    if (problem) {
      setError(problem);
      return;
    }
    settle(true, clean);
  };

  const confirmLabel = options.confirmLabel || (kind === 'prompt' ? 'Save' : 'OK');

  return (
    <div className={inline ? 'app-dialog-inline-wrap' : 'app-dialog-layer'}>
      {!inline && <div className="app-dialog-backdrop" onMouseDown={() => settle(false)} />}
      <form
        ref={dialogRef}
        className={`app-dialog${inline ? ' is-inline' : ''}`}
        role={kind === 'prompt' || kind === 'choice' ? 'dialog' : 'alertdialog'}
        aria-modal="true"
        aria-label={options.title}
        onSubmit={handleSubmit}
      >
        <div className="app-dialog-head">
          <div className="app-dialog-title">
            {danger && <AlertTriangle size={15} className="app-dialog-danger-icon" />}
            <span>{options.title}</span>
          </div>
          <button
            type="button"
            className="app-dialog-close"
            onClick={() => settle(false)}
            aria-label="Close"
          >
            <X size={14} />
          </button>
        </div>

        {options.message && <div className="app-dialog-message">{options.message}</div>}

        {request.kind === 'prompt' && (
          <label className="app-dialog-field">
            {request.options.label && <span>{request.options.label}</span>}
            <input
              ref={inputRef}
              type="text"
              className="app-dialog-input"
              value={value}
              placeholder={request.options.placeholder}
              autoComplete="off"
              aria-invalid={!!error}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
            />
            {error && <span className="app-dialog-error">{error}</span>}
          </label>
        )}

        {request.kind === 'choice' && (
          <>
            <div className="app-dialog-choices" role="radiogroup" aria-label={options.title}>
              {request.options.choices.map((c) => (
                <label key={c.value} className={`app-dialog-choice ${choice === c.value ? 'is-on' : ''}`}>
                  <input type="radio" name={`choice-${request.id}`} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} />
                  <span className="app-dialog-choice-text">
                    <span>{c.label}</span>
                    {c.hint && <small>{c.hint}</small>}
                  </span>
                </label>
              ))}
            </div>
            {request.options.textLabel && (
              <label className="app-dialog-field">
                <span>{request.options.textLabel}</span>
                <textarea
                  className="app-dialog-input app-dialog-textarea"
                  value={value}
                  maxLength={1000}
                  rows={3}
                  placeholder={request.options.textPlaceholder}
                  onChange={(e) => setValue(e.target.value)}
                />
              </label>
            )}
          </>
        )}

        <div className="app-dialog-actions">
          {request.kind !== 'alert' && (
            <button type="button" className="app-dialog-btn" onClick={() => settle(false)}>
              {(request.kind === 'confirm' && request.options.cancelLabel) || 'Cancel'}
            </button>
          )}
          <button
            ref={confirmRef}
            type="submit"
            className={`app-dialog-btn is-primary ${danger ? 'is-danger' : ''}`}
            disabled={(request.kind === 'prompt' && !value.trim() && !request.options.optional) || (request.kind === 'choice' && !choice)}
          >
            {kind === 'prompt' && <Check size={13} />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
