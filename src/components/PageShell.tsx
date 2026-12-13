import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import './PageShell.css';

/**
 * Standard page model, taken from the Media page. Build new pages from these instead of one-off
 * markup so they share the masthead, spacing and enter transition:
 *
 *   <PageShell title="Music Wire" meta="Friday 11 December">…</PageShell>      full page in <main>
 *   <PageModal title="Settings" sections={…} activeSection=… …>…</PageModal>   same page in a modal
 *   <PageSection title="Deezer" description="…" status="Linked">…</PageSection>
 *   <PageRow title="Workspaces" description="…">{control}</PageRow>
 */

interface PageHeadProps {
  title: string;
  /** Small accent line next to the title: a date, an edition, a count. */
  meta?: React.ReactNode;
  /** Right side of the masthead. */
  aside?: React.ReactNode;
}

const PageHead: React.FC<PageHeadProps> = ({ title, meta, aside }) => (
  <header className="page-head">
    <div className="page-head-main">
      <h1 className="page-title">{title}</h1>
      {meta && <span className="page-meta">{meta}</span>}
    </div>
    {aside}
  </header>
);

interface PageShellProps extends PageHeadProps {
  className?: string;
  children: React.ReactNode;
}

export const PageShell: React.FC<PageShellProps> = ({ className = '', children, ...head }) => (
  <div className={`page-shell page-enter ${className}`}>
    <PageHead {...head} />
    {children}
  </div>
);

export interface PageNavItem<Id extends string> {
  id: Id;
  label: string;
  icon?: React.ReactNode;
}

interface PageModalProps<Id extends string> extends Omit<PageHeadProps, 'aside'> {
  onClose: () => void;
  sections: PageNavItem<Id>[];
  activeSection: Id;
  onSelectSection: (id: Id) => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function PageModal<Id extends string>({
  title,
  meta,
  onClose,
  sections,
  activeSection,
  onSelectSection,
  footer,
  children,
}: PageModalProps<Id>): React.ReactElement {
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => previouslyFocused?.focus?.();
  }, []);

  // Stable listener: the app's own Escape handler re-renders first, and re-subscribing on every
  // new onClose would drop this listener in the middle of that same key event.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [activeSection]);

  return (
    <div className="page-modal-layer">
      <div className="page-modal-backdrop" onClick={onClose} />
      <div
        ref={dialogRef}
        className="page-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <PageHead
          title={title}
          meta={meta}
          aside={
            <button type="button" className="page-close-btn" onClick={onClose} title="Close (Esc)" aria-label="Close">
              <X size={15} />
            </button>
          }
        />
        <div className="page-modal-columns">
          <nav className="page-nav" aria-label={`${title} sections`}>
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`page-nav-item ${section.id === activeSection ? 'is-active' : ''}`}
                aria-current={section.id === activeSection ? 'page' : undefined}
                onClick={() => onSelectSection(section.id)}
              >
                {section.icon}
                <span>{section.label}</span>
              </button>
            ))}
          </nav>
          <div ref={bodyRef} className="page-modal-body custom-fmsort-scrollbar">
            <div key={activeSection} className="page-enter">
              {children}
            </div>
          </div>
        </div>
        {footer && <footer className="page-modal-footer">{footer}</footer>}
      </div>
    </div>
  );
}

interface PageSectionProps {
  title: string;
  description?: React.ReactNode;
  /** Short state shown next to the title. */
  status?: React.ReactNode;
  statusTone?: 'on' | 'off';
  children?: React.ReactNode;
}

export const PageSection: React.FC<PageSectionProps> = ({
  title,
  description,
  status,
  statusTone = 'off',
  children,
}) => (
  <section className="page-section">
    <div className="page-section-head">
      <h2 className="page-section-title">{title}</h2>
      {status && <span className={`page-section-status is-${statusTone}`}>{status}</span>}
    </div>
    {description && <p className="page-section-desc">{description}</p>}
    {children}
  </section>
);

interface PageRowProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
}

export const PageRow: React.FC<PageRowProps> = ({ title, description, children }) => (
  <div className="page-row">
    <div className="page-row-text">
      <div className="page-row-title">{title}</div>
      {description && <div className="page-row-desc">{description}</div>}
    </div>
    {children}
  </div>
);

interface PageSwitchProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

export const PageSwitch: React.FC<PageSwitchProps> = ({ label, checked, disabled, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    className={`page-switch ${checked ? 'is-on' : ''}`}
    onClick={() => onChange(!checked)}
  >
    <span className="page-switch-knob" />
  </button>
);
