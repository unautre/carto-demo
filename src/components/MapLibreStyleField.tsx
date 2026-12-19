import { useEffect, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { CodeEditor } from './CodeEditor';
import { DEFAULT_MAPLIBRE_STYLE, parseMaplibreStyle } from '../maplibre/style';

interface Props {
  value: string;
  onSave: (style: string) => void;
}

// Loaded once, on first use: the style spec it pulls in is too big for the main bundle.
let extensionsPromise: Promise<Extension[]> | undefined;
function loadStyleExtensions() {
  extensionsPromise ??= import('../maplibre/styleEditor').then((m) => m.maplibreStyleExtensions());
  return extensionsPromise;
}

/**
 * The MapLibre style editor: a style.json URL or the style JSON itself, with spec-driven completion
 * (Ctrl+Space, or just type) and inline validation. Saved when focus leaves the editor, if usable.
 */
export function MapLibreStyleField({ value, onSave }: Props) {
  const [draft, setDraft] = useState(value);
  const [extensions, setExtensions] = useState<Extension[] | undefined>();
  const [error, setError] = useState('');

  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    let alive = true;
    loadStyleExtensions().then((ext) => alive && setExtensions(ext));
    return () => {
      alive = false;
    };
  }, []);

  const commit = (text: string) => {
    const parsed = parseMaplibreStyle(text);
    setError(parsed.ok ? '' : parsed.error);
    if (parsed.ok && text !== value) onSave(text);
  };

  return (
    <div className="field">
      <span>Style (style.json URL or JSON)</span>
      <CodeEditor
        value={draft}
        onChange={setDraft}
        onBlur={() => commit(draft)}
        language="plain"
        extensions={extensions}
        minHeight="120px"
        maxHeight="360px"
        placeholder="https://tiles.openfreemap.org/styles/liberty — or paste a style JSON"
      />
      {error && <div className="error-box">{error}</div>}
      <div className="settings-foot">
        <span className="muted">Applied when you leave the editor. Ctrl+Space for suggestions.</span>
        <button type="button" className="btn small" onClick={() => { setDraft(DEFAULT_MAPLIBRE_STYLE); commit(DEFAULT_MAPLIBRE_STYLE); }}>
          Example style
        </button>
      </div>
    </div>
  );
}
