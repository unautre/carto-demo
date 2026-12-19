import { describe, expect, it } from 'vitest';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { json } from '@codemirror/lang-json';
import { parseErrorPath, specAtPath, styleCompletions, styleDiagnostics } from './styleEditor';
import { DEFAULT_MAPLIBRE_STYLE } from './style';

/** Completion labels at the `|` in `doc` (the marker is removed). */
function complete(doc: string, explicit = true): string[] {
  const pos = doc.indexOf('|');
  const state = EditorState.create({ doc: doc.replace('|', ''), extensions: [json()] });
  const result = styleCompletions(new CompletionContext(state, pos, explicit));
  return result ? result.options.map((o) => o.label) : [];
}

function state(doc: string) {
  return EditorState.create({ doc, extensions: [json()] });
}

describe('specAtPath', () => {
  it('resolves root, layer, and type-dependent paint/layout/source specs', () => {
    expect(specAtPath([], {})).toHaveProperty('layers');
    expect(specAtPath(['layers', 0], {})).toHaveProperty('source-layer');
    expect(Object.keys(specAtPath(['layers', 0, 'paint'], { layerType: 'line' })!)).toContain('line-width');
    expect(Object.keys(specAtPath(['layers', 0, 'paint'], { layerType: 'line' })!)).not.toContain('fill-color');
    expect(specAtPath(['sources', 'osm'], { sourceType: 'raster' })).toHaveProperty('tileSize');
    expect(specAtPath(['light'], {})).toHaveProperty('anchor');
  });

  it('merges every variant when the discriminating "type" is missing', () => {
    const paint = Object.keys(specAtPath(['layers', 3, 'paint'], {})!);
    expect(paint).toContain('fill-color');
    expect(paint).toContain('line-width');
  });

  it('gives up on free-form or unknown places', () => {
    expect(specAtPath(['metadata'], {})).toBeUndefined();
    expect(specAtPath(['nope'], {})).toBeUndefined();
    expect(specAtPath(['layers'], {})).toBeUndefined();
  });
});

describe('styleCompletions', () => {
  it('suggests root keys not already present', () => {
    const labels = complete('{ "version": 8, | }');
    expect(labels).toContain('"layers"');
    expect(labels).toContain('"sources"');
    expect(labels).not.toContain('"version"');
  });

  it('suggests paint properties for the layer\'s own type, while typing a key', () => {
    const labels = complete('{ "layers": [ { "id": "a", "type": "line", "paint": { "line-c|" } } ] }');
    expect(labels).toContain('"line-color"');
    expect(labels).not.toContain('"fill-color"');
  });

  it('copes with the broken JSON of a half-typed key or value', () => {
    expect(complete('{ "layers": [ { "type": "fill", "paint": { "fill-o|\n')).toContain('"fill-opacity"');
    expect(complete('{ "layers": [ { "type": "li|\n')).toContain('"line"');
    expect(complete('{ "vers|')).toContain('"version"');
  });

  it('works in the second layer of the array, with an earlier layer of another type', () => {
    const labels = complete('{ "layers": [ { "id": "a", "type": "fill" }, { "id": "b", "type": "circle", "paint": { | } } ] }');
    expect(labels).toContain('"circle-radius"');
    expect(labels).not.toContain('"fill-color"');
  });

  it('suggests enum values for a property', () => {
    expect(complete('{ "layers": [ { "type": | } ] }')).toEqual(expect.arrayContaining(['"fill"', '"line"', '"symbol"', '"background"']));
    expect(complete('{ "layers": [ { "type": "line", "layout": { "line-cap": "|" } } ] }')).toEqual(['"butt"', '"round"', '"square"']);
  });

  it('suggests source types, and source keys for the chosen type', () => {
    expect(complete('{ "sources": { "s": { "type": | } } }')).toEqual(expect.arrayContaining(['"vector"', '"raster"', '"geojson"']));
    const keys = complete('{ "sources": { "s": { "type": "geojson", | } } }');
    expect(keys).toContain('"data"');
    expect(keys).not.toContain('"tileSize"');
  });

  it("suggests the style's own source ids for a layer's \"source\"", () => {
    expect(complete('{ "sources": { "osm": {}, "terrain": {} }, "layers": [ { "source": | } ] }')).toEqual(['"osm"', '"terrain"']);
  });

  it('suggests booleans', () => {
    expect(complete('{ "sources": { "s": { "type": "vector", "volatile": | } } }')).toEqual(['true', 'false']);
  });

  it('offers nothing inside free-form places', () => {
    expect(complete('{ "metadata": { | } }')).toEqual([]);
  });
});

describe('parseErrorPath', () => {
  it('splits a validator message into path and text', () => {
    expect(parseErrorPath('layers[1].paint.line-width: number expected, string found')).toEqual({
      path: ['layers', 1, 'paint', 'line-width'],
      text: 'number expected, string found',
    });
    expect(parseErrorPath('missing required property "sources"')).toBeUndefined();
  });
});

describe('styleDiagnostics', () => {
  it('accepts the default example style', () => {
    expect(styleDiagnostics(state(DEFAULT_MAPLIBRE_STYLE))).toEqual([]);
  });

  it('underlines the offending key', () => {
    const doc = '{"version": 8, "sources": {}, "layers": [{"id": "a", "type": "background", "paint": {"background-colr": "red"}}]}';
    const [d] = styleDiagnostics(state(doc));
    expect(d.message).toContain('unknown property "background-colr"');
    expect(doc.slice(d.from, d.to)).toBe('"background-colr"');
  });

  it('puts errors without a path at the start of the document', () => {
    const [d] = styleDiagnostics(state('{"version": 8, "layers": []}'));
    expect(d.message).toContain('sources');
    expect(d.from).toBe(0);
  });

  it('leaves syntax errors and style URLs alone', () => {
    expect(styleDiagnostics(state('{"version": '))).toEqual([]);
    expect(styleDiagnostics(state('https://tiles.openfreemap.org/styles/liberty'))).toEqual([]);
  });
});
