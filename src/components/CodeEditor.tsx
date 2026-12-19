import { useMemo } from 'react';
import { javascript } from '@codemirror/lang-javascript';
import { sql } from '@codemirror/lang-sql';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import ReactCodeMirror from '@uiw/react-codemirror';

/** Matches this app's own field styling (see `.field textarea` in styles.css) — follows light/dark via the CSS custom properties themselves, no JS theme-switching needed. */
const appTheme = EditorView.theme({
  '&': {
    fontSize: '13px',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    backgroundColor: 'var(--bg)',
    color: 'var(--text)',
  },
  '&.cm-focused': {
    outline: 'none',
    borderColor: 'var(--accent)',
  },
  '.cm-content': {
    fontFamily: 'ui-monospace, monospace',
    padding: '8px 10px',
    caretColor: 'var(--text)',
  },
  '.cm-gutters': { display: 'none' },
  '.cm-placeholder': { color: 'var(--muted)' },
  '.cm-scroller': { overflow: 'auto' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-soft)', color: 'var(--text)', border: '1px solid var(--border)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: '#fff' },
  '.cm-completionDetail': { color: 'var(--muted)', marginLeft: '1em', fontStyle: 'normal' },
  '.cm-tooltip-autocomplete ul li[aria-selected] .cm-completionDetail': { color: 'inherit', opacity: 0.85 },
});

/** 'plain': no syntax mode of its own — e.g. a `.proto` schema, which has no CodeMirror 6 language package — or one supplied through `extensions` (e.g. the MapLibre style editor's JSON + completion). */
export type CodeEditorLanguage = 'sql' | 'javascript' | 'plain';

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language: CodeEditorLanguage;
  placeholder?: string;
  minHeight?: string;
  /** scrolls beyond this */
  maxHeight?: string;
  autoFocus?: boolean;
  /** extra CodeMirror extensions, e.g. a language with its own completion/linting */
  extensions?: Extension[];
  /** Fired when focus leaves the editor — e.g. to commit a value only once editing is done, instead of on every keystroke. */
  onBlur?: () => void;
}

/** A CodeMirror 6 editor (syntax highlighting + basic completion) shared by every SQL, JS and .proto code field in the app. */
export function CodeEditor({ value, onChange, language, placeholder, minHeight = '80px', maxHeight, autoFocus, onBlur, extensions: extra }: CodeEditorProps) {
  const extensions = useMemo(
    () => [...(language === 'sql' ? [sql()] : language === 'javascript' ? [javascript()] : []), ...(extra ?? []), EditorView.lineWrapping, appTheme],
    [language, extra],
  );

  return (
    <ReactCodeMirror
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      extensions={extensions}
      theme="none"
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        highlightActiveLineGutter: false,
        highlightActiveLine: false,
      }}
      placeholder={placeholder}
      minHeight={minHeight}
      maxHeight={maxHeight}
      autoFocus={autoFocus}
    />
  );
}
