import { useEffect, useRef, useState } from 'react';
import { closeAsk, runScript, useScriptAsk } from '../lib/scripts';

/** The box a script command that takes an argument asks in (src/lib/scripts.ts). Enter runs it, Esc drops it. */
export function ScriptPrompt() {
  const script = useScriptAsk((s) => s.asking);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setText('');
    if (script) requestAnimationFrame(() => input.current?.focus());
  }, [script]);
  if (!script) return null;
  return (
    <div className="script-ask">
      <span className="script-ask-title">{script.title}</span>
      <input
        ref={input}
        value={text}
        placeholder={script.ask?.placeholder}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={closeAsk}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); closeAsk(); }
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            const said = text.trim();
            if (!said && !script.ask?.optional) return;
            closeAsk();
            void runScript(script, said);
          }
        }}
      />
    </div>
  );
}
