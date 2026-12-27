import { useLayoutEffect, useRef } from 'react';
import { mountLineBox, type LineBox } from '../lib/lineBox';

/** One of the AI sidebar's text boxes (lineBox.ts): `value` and `onChange` as with a textarea; `control` is given the
 *  box's handle (its text, selection and caret), `elRef` its element. */
export function LineBoxView({ value, onChange, className, placeholder, onKeyDown, onPaste, onBlur, control, elRef }: {
  value: string; onChange: (text: string) => void; className: string; placeholder?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void; onPaste?: (e: React.ClipboardEvent<HTMLDivElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLDivElement>) => void; control?: React.RefObject<LineBox | null>; elRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<LineBox | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  useLayoutEffect(() => {
    const b = mountLineBox(ref.current!, (text) => changed.current(text));
    b.set(value, false);
    box.current = b;
    if (control) control.current = b;
    return () => { b.destroy(); box.current = null; if (control) control.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { box.current?.set(value); }, [value]);
  return (
    <div ref={(n) => { ref.current = n; if (elRef) elRef.current = n; }} className={className} contentEditable="plaintext-only" spellCheck={false}
      role="textbox" aria-multiline="true" aria-placeholder={placeholder} data-placeholder={placeholder}
      onKeyDown={onKeyDown} onPaste={onPaste} onBlur={onBlur} />
  );
}
