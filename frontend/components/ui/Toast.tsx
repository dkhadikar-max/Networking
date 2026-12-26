'use client';

import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';

type ToastItem = { id: number; message: string; type: 'success' | 'error' | 'info' };
type ToastCtx = { toast: (msg: string, type?: ToastItem['type']) => void };

const ICONS: Record<ToastItem['type'], { color: string; path: string }> = {
  success: { color: '#5EEAD4', path: 'M5 12.5l4.5 4.5L19 7.5' },
  error: { color: '#FCA5A5', path: 'M12 7v6M12 16.5v.5' },
  info: { color: '#CBD5E1', path: 'M12 11v6M12 7v.5' },
};
let nextId = 0;

const ToastContext = createContext<ToastCtx | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = ++nextId;
    // The same message again replaces the first instead of stacking, and at most two show at once.
    setItems(prev => [...prev.filter(t => t.message !== message), { id, message, type }].slice(-2));
    setTimeout(() => setItems(prev => prev.filter(t => t.id !== id)), 3000);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] flex flex-col gap-2 items-center pointer-events-none px-4 w-full">
        {items.map(t => (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            className="toast-pill toast-enter flex items-center gap-2.5 pl-3.5 pr-4 py-2.5 text-[13px] font-medium leading-snug text-white"
            style={{ maxWidth: 'min(400px, 100%)' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ICONS[t.type].color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
              {t.type !== 'success' && <circle cx="12" cy="12" r="10" strokeWidth="2" />}
              <path d={ICONS[t.type].path} />
            </svg>
            <span className="min-w-0 break-words">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx.toast;
}
