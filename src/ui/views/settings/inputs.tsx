import { useState } from 'react';
import { Field } from '../../components/controls';

export function DecimalInput({
  value,
  onCommit,
  label,
}: {
  value: number;
  onCommit: (n: number) => void;
  label: string;
}) {
  const [text, setText] = useState(String(value).replace('.', ','));
  return (
    <input
      className="input num input-narrow"
      inputMode="decimal"
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const n = Number(text.replace(',', '.'));
        if (Number.isFinite(n) && n >= 0 && n !== value) onCommit(n);
        else setText(String(value).replace('.', ','));
      }}
    />
  );
}

export function NumField({
  label,
  value,
  onCommit,
  hint,
  unit = 'min',
  min,
  max,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
  hint?: string;
  unit?: string;
  min: number;
  max: number;
}) {
  const [text, setText] = useState(String(value).replace('.', ','));
  const [err, setErr] = useState('');
  const commit = () => {
    const n = Number(text.replace(',', '.').trim());
    if (!Number.isFinite(n) || n < min || n > max) {
      setErr(`Ange ett tal mellan ${String(min).replace('.', ',')} och ${String(max).replace('.', ',')}.`);
      return;
    }
    setErr('');
    if (n !== value) onCommit(n);
  };
  return (
    <Field
      label={`${label}${unit ? ` (${unit})` : ''}`}
      hint={err ? <span className="text-error">{err}</span> : hint}
    >
      <input
        className="input num"
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </Field>
  );
}
