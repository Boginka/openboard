import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';

export function Check({ done, label, onToggle, small }: { done: boolean; label: string; onToggle: () => void; small?: boolean }) {
  return (
    <button
      class={`chk${done ? ' done' : ''}${small ? ' small' : ''}`}
      aria-label={done ? `Mark ${label} as not done` : `Complete ${label}`}
      aria-pressed={done}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {done && (
        <svg width={small ? 12 : 14} height={small ? 12 : 14} viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 12l5 5 9-10" />
        </svg>
      )}
    </button>
  );
}

export function Icon({ name }: { name: 'today' | 'timeline' | 'list' | 'board' | 'search' }) {
  const common = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' as const, 'aria-hidden': true };
  switch (name) {
    case 'today':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      );
    case 'timeline':
      return (
        <svg {...common}>
          <path d="M4 6h9M8 12h10M6 18h7" />
        </svg>
      );
    case 'list':
      return (
        <svg {...common}>
          <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
        </svg>
      );
    case 'board':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="5" height="16" rx="1.5" />
          <rect x="10" y="4" width="5" height="10" rx="1.5" />
          <rect x="17" y="4" width="4" height="13" rx="1.5" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common} width={16} height={16}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
      );
  }
}

/// A centered modal; Escape or a click outside closes it.
export function Modal({ onClose, children, label }: { onClose: () => void; children: ComponentChildren; label: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div class="dialog-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="card" role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  );
}
