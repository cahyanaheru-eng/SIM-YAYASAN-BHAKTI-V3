import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

export interface RowActionItem {
  label: string;
  icon?: React.ReactNode;
  onClick?: () => void;
  onFileSelect?: (file?: File) => void;
  accept?: string;
  disabled?: boolean;
  tone?: 'default' | 'primary' | 'warning' | 'danger';
  dividerBefore?: boolean;
  title?: string;
}

interface RowActionMenuProps {
  items: RowActionItem[];
  label?: string;
  align?: 'right' | 'left';
}

const TONE_CLASS: Record<NonNullable<RowActionItem['tone']>, string> = {
  default: 'text-slate-700 hover:bg-slate-100',
  primary: 'text-[#3B449B] hover:bg-indigo-50',
  warning: 'text-amber-800 hover:bg-amber-50',
  danger: 'text-red-700 hover:bg-red-50',
};

export function RowActionMenu({ items, label, align = 'right' }: RowActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.filter(Boolean);

  const updatePosition = () => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 188;
    const estHeight = Math.min(visibleItems.length * 36 + 16, 320);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estHeight && rect.top > estHeight;
    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8));
    const top = openUp ? rect.top - 6 : rect.bottom + 4;
    setCoords({ top, left, openUp });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClose = () => setOpen(false);

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [open]);

  if (visibleItems.length === 0) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label || 'Aksi lainnya'}
        className={`inline-flex items-center justify-center gap-1 px-2 py-1 text-xs font-medium border rounded transition-colors ${
          open
            ? 'border-[#3B449B] bg-indigo-50 text-[#3B449B]'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
        }`}
      >
        <MoreVertical className="w-3.5 h-3.5 shrink-0" />
        {label ? <span>{label}</span> : null}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: 188,
              transform: coords.openUp ? 'translateY(-100%)' : undefined,
              zIndex: 9999,
            }}
            className="bg-white border border-slate-200 rounded-lg shadow-xl py-1 text-xs select-none"
          >
            {visibleItems.map((it, idx) => {
              const cls = `w-full flex items-center gap-2 px-3 py-2 text-left font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                TONE_CLASS[it.tone || 'default']
              }`;
              return (
                <React.Fragment key={`${it.label}-${idx}`}>
                  {it.dividerBefore && <div className="my-1 border-t border-slate-100" />}
                  {it.onFileSelect ? (
                    <label
                      role="menuitem"
                      title={it.title}
                      className={it.disabled ? `${cls} opacity-50 pointer-events-none` : cls}
                    >
                      {it.icon && <span className="shrink-0 w-3.5 h-3.5 flex items-center justify-center">{it.icon}</span>}
                      <span className="truncate">{it.label}</span>
                      <input
                        type="file"
                        accept={it.accept}
                        className="hidden"
                        disabled={it.disabled}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          setOpen(false);
                          it.onFileSelect?.(file);
                        }}
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      title={it.title}
                      disabled={it.disabled}
                      onClick={() => {
                        setOpen(false);
                        it.onClick?.();
                      }}
                      className={cls}
                    >
                      {it.icon && <span className="shrink-0 w-3.5 h-3.5 flex items-center justify-center">{it.icon}</span>}
                      <span className="truncate">{it.label}</span>
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
