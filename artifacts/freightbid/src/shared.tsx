import type { ReactNode } from 'react';
import { Activity } from 'lucide-react';

export const money = (cents?: number) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2,
}).format((cents || 0) / 100);
export const prettyDate = (raw: string) => raw ? new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(raw)) : 'Date to be confirmed';
export const greetingName = (name: string) => name.split(' ')[0] || 'there';
export const DEMO_MODE = import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === 'true';
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function Metric({ label, value, icon }: { label: string; value: string | number; icon: ReactNode }) {
  return <div className="metric-card"><span className="metric-icon">{icon}</span><div><small>{label}</small><strong data-testid={`metric-${label.toLowerCase().replaceAll(' ', '-')}`}>{value}</strong></div></div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span className="field-label">{label}</span>{children}</label>;
}

export function PageLoading() {
  return <div className="page"><div className="skeleton-heading" /><div className="skeleton-grid"><div /><div /><div /></div><div className="skeleton-block" /><div className="skeleton-block short" /></div>;
}

export function SkeletonList() {
  return <div className="skeleton-list"><div /><div /><div /></div>;
}

export function QueryError({ text, retry }: { text: string; retry: () => void }) {
  return <div className="error-state"><span><Activity size={20} /></span><div><b>Couldn’t load this view</b><p>{text}</p><button className="button button-outline" onClick={retry} data-testid="button-retry">Try again</button></div></div>;
}

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon">{icon}</span><h3>{title}</h3><p>{text}</p>{action}</div>;
}

export function statusTone(status: string) {
  const value = status.toLowerCase();
  if (['completed', 'delivered', 'approved'].includes(value)) return 'tone-green';
  if (['cancelled', 'canceled', 'rejected', 'disputed'].includes(value)) return 'tone-red';
  if (['open', 'pending', 'booked', 'accepted'].includes(value)) return 'tone-amber';
  return 'tone-slate';
}
