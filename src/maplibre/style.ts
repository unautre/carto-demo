// Kept free of runtime imports from maplibre-gl / its style spec: `layers/deckLayers.ts` (and so the
// app's main bundle) imports this module for the defaults, while maplibre-gl itself only loads lazily
// once a MapLibre basemap is actually shown (see components/MapLibreBasemap.tsx).
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';

/**
 * A small, keyless example style (OpenFreeMap's OpenMapTiles-schema vector tiles), so switching to
 * MapLibre shows something immediately and gives the JSON editor a realistic starting point. No
 * symbol layers: those would need `glyphs` (and usually `sprite`) too.
 */
export const DEFAULT_MAPLIBRE_STYLE = JSON.stringify(
  {
    version: 8,
    sources: {
      // Its TileJSON carries the attribution, which MapLibre shows on its own.
      openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#f2efe9' } },
      { id: 'park', type: 'fill', source: 'openmaptiles', 'source-layer': 'park', paint: { 'fill-color': '#d8e8c8' } },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': '#a0c8f0' } },
      {
        id: 'roads',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 14, 4] },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 13,
        paint: { 'fill-color': '#d9d0c9', 'fill-outline-color': '#c8bdb4' },
      },
    ],
  },
  null,
  2,
);

/** Whether `text` is meant as inline style JSON rather than a style.json URL. */
export function isInlineStyle(text: string): boolean {
  return text.trimStart().startsWith('{');
}

export type ParsedStyle = { ok: true; style: string | StyleSpecification } | { ok: false; error: string };

/**
 * What to hand `maplibregl.Map#setStyle`: the parsed object for inline JSON, the URL as-is otherwise.
 * Only checks that it's usable at all (valid JSON object / non-empty URL); spec-level problems are
 * flagged in the editor (maplibre/styleEditor.ts) and, at runtime, by MapLibre itself.
 */
export function parseMaplibreStyle(text: string): ParsedStyle {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: 'Enter a style.json URL or the style JSON itself' };
  if (!isInlineStyle(trimmed)) return { ok: true, style: trimmed };
  try {
    const style = JSON.parse(trimmed) as unknown;
    if (!style || typeof style !== 'object' || Array.isArray(style)) return { ok: false, error: 'The style must be a JSON object' };
    return { ok: true, style: style as StyleSpecification };
  } catch (e) {
    return { ok: false, error: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
}
