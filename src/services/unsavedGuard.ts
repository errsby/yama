/**
 * Unsaved edits that must not be lost by accident (today: the in-place profile editor). The editor
 * registers itself; anything that would throw its edits away (another page or tab, another profile tab,
 * signing out) asks first with guardUnsaved(). Closing or reloading the browser is covered by the editor's
 * own beforeunload, and a local draft lets edits be restored if they are lost anyway.
 */
import { confirmDialog } from '../components/AppDialog';

interface Guard {
  isDirty: () => boolean;
  /** Throws the edits away (the editor goes back to what is saved). */
  discard: () => void;
}

let guard: Guard | null = null;
let asking: Promise<boolean> | null = null;

export function registerUnsavedGuard(g: Guard): () => void {
  guard = g;
  return () => {
    if (guard === g) guard = null;
  };
}

export const hasUnsavedChanges = (): boolean => Boolean(guard?.isDirty());

/** Asks before unsaved edits are lost. Resolves true when it is fine to go on (nothing unsaved, or Discard). */
export function confirmDiscardUnsaved(): Promise<boolean> {
  if (!hasUnsavedChanges()) return Promise.resolve(true);
  if (asking) return asking;
  asking = confirmDialog({
    title: 'Discard changes?',
    message: 'Your profile edits are not saved yet. Keep editing to save them from the bar at the bottom.',
    confirmLabel: 'Discard',
    cancelLabel: 'Keep editing',
    danger: true,
  })
    .then(ok => {
      if (ok) guard?.discard();
      return ok;
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}

/**
 * Runs `proceed` straight away when nothing is unsaved (so ordinary navigation stays synchronous), and
 * otherwise only after the person chooses Discard. Returns whether it ran straight away.
 */
export function guardUnsaved(proceed: () => void): boolean {
  if (!hasUnsavedChanges()) {
    proceed();
    return true;
  }
  void confirmDiscardUnsaved().then(ok => ok && proceed());
  return false;
}

// ---- a local copy of unsaved edits, to offer them back after an accidental loss

const DRAFT_PREFIX = 'yama_profile_draft::';
const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredDraft<P, L> {
  profile: P;
  layout: L;
  at: number;
}

export function readProfileDraft<P, L>(owner: string, now = Date.now()): StoredDraft<P, L> | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + owner);
    if (!raw) return null;
    const d = JSON.parse(raw) as StoredDraft<P, L>;
    if (!d || typeof d !== 'object' || !d.profile || !d.layout || typeof d.at !== 'number' || now - d.at > DRAFT_MAX_AGE_MS) return null;
    return d;
  } catch {
    return null;
  }
}

export function writeProfileDraft<P, L>(owner: string, profile: P, layout: L): void {
  try {
    localStorage.setItem(DRAFT_PREFIX + owner, JSON.stringify({ profile, layout, at: Date.now() }));
  } catch {
    // Full or unavailable storage: the dialogs still protect the edits
  }
}

export function clearProfileDraft(owner: string): void {
  try {
    localStorage.removeItem(DRAFT_PREFIX + owner);
  } catch {}
}
