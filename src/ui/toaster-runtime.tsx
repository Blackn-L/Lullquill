import { createRoot } from 'react-dom/client';
import { CircleCheckIcon, InfoIcon, OctagonXIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import type { NoticeKind } from './toaster';

/**
 * Heavy notification runtime (React + Sonner). Loaded on idle by
 * src/ui/toaster.tsx, or immediately if a notice is requested first.
 * `toaster.tsx` owns the public, dependency-free notify() facade and timing.
 */
function NoticeIcon({ kind }: { kind: NoticeKind }) {
  const Icon = kind === 'success' ? CircleCheckIcon : kind === 'error' ? OctagonXIcon : InfoIcon;
  return <Icon size={16} strokeWidth={1.8} aria-hidden="true" />;
}

/** Mount shadcn/ui's Sonner toaster once for the application lifetime. */
export function mountToasterView(container: HTMLElement): void {
  createRoot(container).render(<Toaster />);
}

export function showNotice(id: string, message: string, kind: NoticeKind): void {
  toast.custom(
    () => (
      <div className={`toast toast--${kind}`} role="status" aria-atomic="true" data-kind={kind}>
        <span className="toast__icon" aria-hidden="true">
          <NoticeIcon kind={kind} />
        </span>
        <span className="toast__text">{message}</span>
      </div>
    ),
    { id, duration: Infinity },
  );
}

export function hideNotice(id: string): void {
  toast.dismiss(id);
}
