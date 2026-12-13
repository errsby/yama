import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GripHorizontal, Maximize2, X } from 'lucide-react';

export interface OverlayNotificationAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'yes' | 'no';
  active?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}

export interface OverlayNotificationItem {
  id: string;
  kind: string;
  badge: string;
  tag?: string;
  eyebrow?: string;
  icon?: React.ReactNode;
  media?: React.ReactNode;
  title: string;
  body: string;
  metaStrip?: React.ReactNode;
  expandLabel?: string;
  onExpand?: () => void;
  actions?: OverlayNotificationAction[];
  onDismiss: () => void;
  /** Draws its own card in the stack instead of the standard one (Did You Know uses a compact card). */
  render?: () => React.ReactNode;
}

export interface OverlayViewportInsets {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

interface OverlayToastCardProps {
  item: OverlayNotificationItem;
}

export const OverlayToastCard: React.FC<OverlayToastCardProps> = ({ item }) => {
  return (
    <aside
      className="overlay-toast-card studio-glass-panel"
      role="status"
      aria-live="polite"
      aria-label={`${item.badge}: ${item.title}`}
      data-overlay-kind={item.kind}
    >
      <div className="overlay-toast-header">
        <div className="overlay-toast-badge">
          {item.icon}
          <span>{item.badge}</span>
          {item.tag && <span className="overlay-tag-pill">{item.tag}</span>}
        </div>
        {item.eyebrow && <div className="overlay-toast-eyebrow">{item.eyebrow}</div>}
        <button
          type="button"
          className="overlay-icon-btn"
          onClick={item.onDismiss}
          title="Dismiss"
          aria-label={`Dismiss ${item.badge}`}
        >
          <X size={14} />
        </button>
      </div>

      <div className="overlay-toast-body">
        {item.media && <div className="overlay-toast-media">{item.media}</div>}
        <div className="overlay-toast-copy">
          <div className="overlay-toast-title">{item.title}</div>
          <p className="overlay-toast-desc">{item.body}</p>
        </div>
      </div>

      {item.metaStrip && <div className="overlay-toast-meta">{item.metaStrip}</div>}

      {(item.onExpand || (item.actions && item.actions.length > 0)) && (
        <div className="overlay-toast-actions">
          {item.actions?.map(action => (
            <button
              key={action.id}
              type="button"
              className={`overlay-btn overlay-btn-${action.variant || 'secondary'} ${action.active ? 'is-active' : ''}`}
              onClick={action.onClick}
              disabled={action.disabled}
              title={action.title}
              aria-pressed={action.active}
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          ))}
          {item.onExpand && (
            <button
              type="button"
              className="overlay-btn overlay-btn-primary"
              onClick={item.onExpand}
            >
              <Maximize2 size={12} />
              <span>{item.expandLabel || 'Expand'}</span>
            </button>
          )}
        </div>
      )}
    </aside>
  );
};

interface OverlayHostProps {
  notifications: OverlayNotificationItem[];
  insets?: OverlayViewportInsets;
  children?: React.ReactNode;
}

export const OverlayHost: React.FC<OverlayHostProps> = ({
  notifications,
  insets,
  children,
}) => {
  if (typeof document === 'undefined') return null;

  const leftInset = Math.max(0, insets?.left ?? 0);
  const rightInset = Math.max(0, insets?.right ?? 0);
  const topInset = Math.max(0, insets?.top ?? 0);
  const bottomInset = Math.max(0, insets?.bottom ?? 0);

  return createPortal(
    <div
      className="fmsort-overlay-portal"
      style={
        {
          '--overlay-safe-left': `${leftInset}px`,
          '--overlay-safe-right': `${rightInset}px`,
          '--overlay-safe-top': `${topInset}px`,
          '--overlay-safe-bottom': `${bottomInset}px`,
        } as React.CSSProperties
      }
    >
      {children}
      {notifications.length > 0 && (
        <div className="overlay-toast-stack" aria-label="Notifications">
          {notifications.map(item =>
            item.render ? <React.Fragment key={item.id}>{item.render()}</React.Fragment> : <OverlayToastCard key={item.id} item={item} />
          )}
        </div>
      )}
    </div>,
    document.body
  );
};

interface StudioOverlayDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  tag?: string;
  icon?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  ariaLabel?: string;
  insets?: OverlayViewportInsets;
  /** Keeps the drawer where it is ("Lock floating elements"). */
  locked?: boolean;
  /** Extra class on the drawer, to give one kind of drawer its own look. */
  className?: string;
  /** Drawn in place (as an Index subpage): no floating, dragging or own title bar; the Index header has those. */
  inline?: boolean;
  children: React.ReactNode;
}

export const StudioOverlayDrawer: React.FC<StudioOverlayDrawerProps> = ({
  open,
  onClose,
  title,
  tag,
  icon,
  headerActions,
  footer,
  ariaLabel,
  insets,
  locked = false,
  className,
  inline = false,
  children,
}) => {
  const drawerRef = useRef<HTMLElement>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const safeLeft = Math.max(0, insets?.left ?? 0);
  const safeRight = Math.max(0, insets?.right ?? 0);
  const safeBottom = Math.max(0, insets?.bottom ?? 0);

  const clampCoordinates = (x: number, y: number): { x: number; y: number } => {
    const el = drawerRef.current;
    const width = el?.offsetWidth || Math.min(410, window.innerWidth - 24);
    const height = el?.offsetHeight || Math.min(560, window.innerHeight - 36);
    const minX = Math.max(12, safeLeft + 12);
    const maxX = Math.max(minX, window.innerWidth - safeRight - width - 12);
    const minY = 12;
    const maxY = Math.max(minY, window.innerHeight - height - 12);
    return {
      x: Math.min(Math.max(minX, x), maxX),
      y: Math.min(Math.max(minY, y), maxY),
    };
  };

  // Re-clamp dragged drawer when viewport resizes or insets change
  useEffect(() => {
    if (!open || !dragPos) return;
    const handleResize = () => {
      setDragPos(prev => (prev ? clampCoordinates(prev.x, prev.y) : null));
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [open, dragPos !== null, safeLeft, safeRight]);

  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: MouseEvent) => {
      setDragPos(clampCoordinates(e.clientX - dragOffsetRef.current.x, e.clientY - dragOffsetRef.current.y));
    };
    const handleUp = () => setDragging(false);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [dragging, safeLeft, safeRight]);

  if (!open) return null;

  if (inline) {
    return (
      <section className={`overlay-drawer is-inline ${className || ''}`} aria-label={ariaLabel || title}>
        {(icon || tag || headerActions) && (
          <div className="overlay-drawer-inline-bar">
            {icon}
            {tag && <span className="overlay-tag-pill">{tag}</span>}
            <span className="overlay-drawer-inline-gap" />
            {headerActions}
          </div>
        )}
        <div className="overlay-drawer-body">{children}</div>
        {footer && <div className="overlay-drawer-footer">{footer}</div>}
      </section>
    );
  }

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (locked || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const rect = drawerRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragOffsetRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setDragPos({ x: rect.left, y: rect.top });
    setDragging(true);
  };

  return (
    <section
      ref={drawerRef}
      className={`overlay-drawer studio-glass-panel ${className || ''} ${dragging ? 'is-dragging' : ''}`}
      style={
        dragPos
          ? {
              left: `${dragPos.x}px`,
              top: `${dragPos.y}px`,
              right: 'auto',
              bottom: 'auto',
            }
          : {
              right: `${18 + safeRight}px`,
              bottom: `${18 + safeBottom}px`,
              maxHeight: `min(600px, calc(100vh - ${36 + safeBottom}px))`,
            }
      }
      role="dialog"
      aria-label={ariaLabel || title}
    >
      <div
        className="overlay-drawer-header"
        onMouseDown={handleHeaderMouseDown}
        onDoubleClick={() => setDragPos(null)}
        title="Drag to move · Double-click to snap back"
      >
        <div className="overlay-drawer-header-left">
          <GripHorizontal size={14} className="overlay-drag-grip" />
          {icon}
          <span className="overlay-drawer-heading">{title}</span>
          {tag && <span className="overlay-tag-pill">{tag}</span>}
        </div>

        <div className="overlay-drawer-header-controls">
          {headerActions}
          <button
            type="button"
            className="overlay-icon-btn"
            onClick={onClose}
            title="Close drawer (Esc)"
            aria-label={`Close ${title}`}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="overlay-drawer-body custom-fmsort-scrollbar">{children}</div>

      {footer && <div className="overlay-drawer-footer">{footer}</div>}
    </section>
  );
};
