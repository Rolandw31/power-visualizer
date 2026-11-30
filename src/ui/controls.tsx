import { ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from './cx';


export function Section({ title, children, right, defaultOpen = true }: { title: string; children: ReactNode; right?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-line">
      <button
        className="flex w-full items-center gap-2 px-4 py-2.5 text-[11px] font-semibold tracking-wider text-muted uppercase hover:text-fg"
        onClick={() => setOpen(!open)}
      >
        <ChevronDown size={13} className={cx('transition-transform', !open && '-rotate-90')} />
        <span className="flex-1 text-left">{title}</span>
        {right}
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  );
}

export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid grid-cols-[112px_1fr] items-center gap-2 py-[3px]" title={hint}>
      <span className="truncate text-[12px] text-muted">{label}</span>
      <div className="min-w-0">{children}</div>
    </label>
  );
}

/** Numeric input that only commits on blur / Enter, so typing intermediate values is painless. */
export function NumberField({
  value,
  onChange,
  unit,
  step,
  min,
  max,
  placeholder,
  disabled,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value == null ? '' : String(round(value)));
  // Reset the draft when the value changes from outside (React's "adjust state on prop change" pattern).
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value == null ? '' : String(round(value)));
  }
  const commit = () => {
    if (text.trim() === '') return onChange(null);
    const n = Number(text);
    if (!isFinite(n)) return setText(value == null ? '' : String(value));
    let v = n;
    if (min != null) v = Math.max(min, v);
    if (max != null) v = Math.min(max, v);
    if (v !== value) onChange(v);
    else setText(String(round(v)));
  };
  return (
    <div className="relative">
      <input
        className={cx('field tabular font-mono', unit && 'pr-10')}
        value={text}
        inputMode="decimal"
        step={step}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const s = step ?? 1;
            const n = (Number(text) || 0) + (e.key === 'ArrowUp' ? s : -s);
            onChange(Number(n.toFixed(6)));
          }
        }}
      />
      {unit && <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] text-faint">{unit}</span>}
    </div>
  );
}

function round(v: number) {
  return Number(v.toPrecision(8));
}

export function TextField({ value, onChange, placeholder, multiline }: { value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  if (multiline)
    return <textarea className="field" rows={3} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onChange(text)} />;
  return (
    <input
      className="field"
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onChange(text)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select className="field" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" className="flex items-center gap-2 text-[12px] text-muted" onClick={() => onChange(!checked)}>
      <span className={cx('relative h-[18px] w-[32px] rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')}>
        <span className={cx('absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all', checked ? 'left-[16px]' : 'left-[2px]')} />
      </span>
      {label}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-panel-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex items-center gap-1.5 rounded-md font-medium transition-colors',
            size === 'sm' ? 'h-6 px-2 text-[11.5px]' : 'h-7 px-2.5 text-[12.5px]',
            value === o.value ? 'bg-raised text-fg shadow-sm ring-1 ring-line-strong' : 'text-muted hover:text-fg',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = 'ghost',
  title,
  disabled,
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'ghost' | 'solid' | 'outline' | 'danger';
  title?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex h-7 items-center justify-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
        variant === 'ghost' && 'text-muted hover:bg-raised hover:text-fg',
        variant === 'solid' && 'bg-accent text-accent-fg hover:brightness-110',
        variant === 'outline' && 'border border-line text-fg hover:bg-raised',
        variant === 'danger' && 'border border-line text-err hover:bg-err/10',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Stat({ label, value, sub, color }: { label: string; value: ReactNode; sub?: ReactNode; color?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel-2 px-3 py-2.5">
      <div className="text-[10.5px] font-semibold tracking-wider text-faint uppercase">{label}</div>
      <div className="tabular mt-0.5 font-mono text-[17px] font-semibold" style={{ color }}>
        {value}
      </div>
      {sub && <div className="tabular mt-0.5 text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

export function Bar({ value, max = 1, color, warnAt = 0.8 }: { value: number; max?: number; color?: string; warnAt?: number }) {
  const f = max > 0 ? value / max : 0;
  const c = color ?? (f > 1 ? 'var(--color-err)' : f > warnAt ? 'var(--color-warn)' : 'var(--color-ok)');
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, Math.max(0, f * 100))}%`, background: c }} />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-panel-2 px-1 font-mono text-[10px] text-muted">{children}</kbd>;
}
