/**
 * CodeMirror 6 support for editing a MapLibre style as JSON: context-aware autocompletion and
 * inline validation, both driven by `@maplibre/maplibre-gl-style-spec` — the same spec reference and
 * validator maplibre-gl itself uses, so it tracks whatever style version the installed maplibre-gl
 * supports with no hand-maintained JSON Schema.
 *
 * Only loaded lazily (components/MapLibreStyleField.tsx), since the spec package is sizeable.
 */
import { jsonLanguage, json, jsonParseLinter } from '@codemirror/lang-json';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { linter, type Diagnostic } from '@codemirror/lint';
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import type { EditorState, Extension } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { latest, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { EditorView } from '@codemirror/view';

/** One property's entry in the spec reference, e.g. `{ type: 'enum', values: { butt: {}, … }, default: 'butt' }`. */
interface PropSpec {
  type?: string;
  value?: string;
  values?: Record<string, unknown> | unknown[];
  default?: unknown;
  required?: boolean;
  doc?: string;
  minimum?: number;
  maximum?: number;
  units?: string;
}
type ObjectSpec = Record<string, PropSpec>;

const ref = latest as unknown as Record<string, unknown>;

/** A JSON path segment: an object key, or (for array elements) a number. */
type Segment = string | number;

// ---------------------------------------------------------------------------------------------
// Reading the Lezer JSON tree
// ---------------------------------------------------------------------------------------------

function unquote(state: EditorState, node: SyntaxNode): string {
  const raw = state.sliceDoc(node.from, node.to);
  try {
    return JSON.parse(raw) as string;
  } catch {
    return raw.replace(/^"|"$/g, '');
  }
}

/** The value node of a `Property` (the child after `:`), if any. */
function propertyValue(prop: SyntaxNode): SyntaxNode | null {
  const name = prop.getChild('PropertyName');
  let n = name?.nextSibling ?? null;
  while (n && (n.name === ':' || n.type.isError)) n = n.nextSibling;
  return n;
}

/** The `Property` children of an `Object` node, keyed by their (unquoted) names. */
function objectProps(state: EditorState, obj: SyntaxNode): Map<string, SyntaxNode> {
  const props = new Map<string, SyntaxNode>();
  for (const p of obj.getChildren('Property')) {
    const name = p.getChild('PropertyName');
    if (name) props.set(unquote(state, name), p);
  }
  return props;
}

/** A string property's value in an object node, e.g. a layer's `"type"`. */
function stringProp(state: EditorState, obj: SyntaxNode | undefined, key: string): string | undefined {
  const prop = obj && objectProps(state, obj).get(key);
  const value = prop && propertyValue(prop);
  return value?.name === 'String' ? unquote(state, value) : undefined;
}

/** An Array node's element nodes, in order (no brackets, commas or error nodes). */
function arrayItems(arr: SyntaxNode): SyntaxNode[] {
  const items: SyntaxNode[] = [];
  for (let c = arr.firstChild; c; c = c.nextSibling) if (!['[', ']', ','].includes(c.name) && !c.type.isError) items.push(c);
  return items;
}

/** Path from the document root down to `node` (which must be an Object or Array), plus each Object passed through, by depth. */
function pathTo(state: EditorState, node: SyntaxNode): { path: Segment[]; objects: Array<SyntaxNode | undefined> } {
  const chain: SyntaxNode[] = [];
  for (let n: SyntaxNode | null = node; n; n = n.parent) chain.unshift(n);
  const path: Segment[] = [];
  const objects: Array<SyntaxNode | undefined> = [];
  let containerDepth = 0;
  for (let i = 0; i < chain.length; i++) {
    const n = chain[i];
    if (n.name === 'Object' || n.name === 'Array') {
      objects[containerDepth++] = n.name === 'Object' ? n : undefined;
      const child = chain[i + 1];
      if (!child) break;
      if (n.name === 'Object' && child.name === 'Property') {
        const name = child.getChild('PropertyName');
        path.push(name ? unquote(state, name) : '');
      } else if (n.name === 'Array') {
        path.push(arrayItems(n).filter((c) => c.from < child.from).length);
      }
    }
  }
  return { path, objects };
}

// ---------------------------------------------------------------------------------------------
// Resolving a JSON path against the spec reference
// ---------------------------------------------------------------------------------------------

/** Merges several object specs (e.g. every `source_*`), unioning enum values so a `"type"` key offers all of them. */
function mergeSpecs(names: string[]): ObjectSpec {
  const merged: ObjectSpec = {};
  for (const name of names) {
    for (const [key, spec] of Object.entries((ref[name] ?? {}) as ObjectSpec)) {
      const prev = merged[key];
      if (prev?.type === 'enum' && spec.type === 'enum' && isRecord(prev.values) && isRecord(spec.values)) {
        merged[key] = { ...prev, values: { ...prev.values, ...spec.values } };
      } else if (!prev) {
        merged[key] = spec;
      }
    }
  }
  return merged;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The object spec for a reference type name. A few names stand for one of several variants picked
 * by a sibling value: `source` by the source's own `"type"`, `paint`/`layout` by the enclosing
 * layer's `"type"` — falling back to all variants merged when that value isn't there (yet).
 */
function objectSpecFor(typeName: string | undefined, discriminator: string | undefined): ObjectSpec | undefined {
  if (!typeName) return undefined;
  const entry = ref[typeName];
  if (Array.isArray(entry)) {
    const variants = entry as string[];
    const picked = discriminator && variants.find((v) => v === `${typeName}_${discriminator}`);
    return picked ? (ref[picked] as ObjectSpec) : mergeSpecs(variants);
  }
  return isRecord(entry) ? (entry as ObjectSpec) : undefined;
}

/**
 * Walks `path` from `$root`, returning the spec of the object it ends at (for key completion) — or
 * undefined where the spec has nothing to say (free-form `metadata`, expressions, unknown keys, …).
 */
export function specAtPath(path: Segment[], discriminators: { layerType?: string; sourceType?: string }): ObjectSpec | undefined {
  let obj: ObjectSpec | undefined = ref.$root as ObjectSpec;
  let pending: PropSpec | undefined; // set when the last segment led to an array, waiting for an index
  for (const seg of path) {
    if (typeof seg === 'number') {
      if (!pending?.value) return undefined;
      obj = objectSpecFor(pending.value, undefined);
      pending = undefined;
      continue;
    }
    if (!obj) return undefined;
    const prop: PropSpec | undefined = obj[seg] ?? obj['*'];
    if (!prop?.type) return undefined;
    if (prop.type === 'array') {
      pending = prop;
      obj = undefined;
      continue;
    }
    const discriminator = prop.type === 'paint' || prop.type === 'layout' ? discriminators.layerType : prop.type === 'source' ? discriminators.sourceType : undefined;
    obj = objectSpecFor(prop.type, discriminator);
  }
  return pending ? undefined : obj;
}

/** `"type"` values of the nearest enclosing layer (`layers[i]`) and source (`sources.<id>`) objects along a path. */
function discriminatorsFor(state: EditorState, path: Segment[], objects: Array<SyntaxNode | undefined>) {
  const out: { layerType?: string; sourceType?: string } = {};
  // objects[d] is the container reached after d path segments.
  if (path[0] === 'layers' && typeof path[1] === 'number') out.layerType = stringProp(state, objects[2], 'type');
  if (path[0] === 'sources' && typeof path[1] === 'string') out.sourceType = stringProp(state, objects[2], 'type');
  return out;
}

// ---------------------------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------------------------

function describe(spec: PropSpec): string {
  const parts: string[] = [];
  if (spec.type === 'array' && spec.value) parts.push(`${spec.value}[]`);
  else if (spec.type) parts.push(spec.type);
  if (spec.required) parts.push('required');
  if (spec.default !== undefined) parts.push(`default ${JSON.stringify(spec.default)}`);
  return parts.join(' · ');
}

function enumValues(spec: PropSpec): unknown[] {
  if (Array.isArray(spec.values)) return spec.values;
  if (isRecord(spec.values)) return Object.keys(spec.values);
  return [];
}

/** Value completions for one property: enum values, booleans, and a layer's `"source"` → the style's own source ids. */
function valueOptions(state: EditorState, spec: PropSpec, key: string, path: Segment[], root: SyntaxNode | undefined): Completion[] {
  if (key === 'source' && path[0] === 'layers') {
    const sources = root && objectProps(state, root).get('sources');
    const sourcesObj = sources && propertyValue(sources);
    if (sourcesObj?.name === 'Object') {
      return [...objectProps(state, sourcesObj).keys()].map((id) => ({ label: JSON.stringify(id), type: 'variable', detail: 'source' }));
    }
    return [];
  }
  if (spec.type === 'boolean') return ['true', 'false'].map((label) => ({ label, type: 'keyword' }));
  return enumValues(spec).map((v) => {
    const meta = isRecord(spec.values) ? (spec.values[String(v)] as { doc?: string } | undefined) : undefined;
    return { label: JSON.stringify(v), type: 'enum', info: meta?.doc, boost: v === spec.default ? 1 : 0 };
  });
}

/** CodeMirror completion source for a MapLibre style JSON document. */
export function styleCompletions(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  let node: SyntaxNode = tree.resolveInner(pos, -1);

  // The token being typed: a (possibly unterminated) string, or a bare word (e.g. `tr` → `true`).
  const word = context.matchBefore(/"(?:[^"\\]|\\.)*"?|[\w-]+/);
  const from = word ? word.from : pos;
  if (!word && !context.explicit) return null;

  // Climb to the nearest Property or container; an error node sits wherever the parse broke off.
  while (node.parent && !['Property', 'Object', 'Array', 'JsonText'].includes(node.name)) node = node.parent;

  let isKey: boolean;
  let container: SyntaxNode | null;
  let prop: SyntaxNode | null = null;
  let hasColon = false;
  if (node.name === 'Property') {
    const name = node.getChild('PropertyName');
    hasColon = !!node.getChild(':');
    isKey = !hasColon || pos <= (name?.to ?? 0);
    container = node.parent;
    if (!isKey) prop = node;
  } else if (node.name === 'Object') {
    isKey = true;
    container = node;
  } else {
    return null; // inside an array (other than of objects) or at top level: nothing to suggest
  }
  if (!container || container.name !== 'Object') return null;

  const { path, objects } = pathTo(state, container);
  const root = objects[0];
  const spec = specAtPath(path, discriminatorsFor(state, path, objects));
  if (!spec) return null;

  if (isKey) {
    const present = objectProps(state, container);
    const typing = word && state.sliceDoc(word.from, word.to).replace(/^"|"$/g, '');
    const options: Completion[] = Object.entries(spec)
      .filter(([key]) => key !== '*' && (!present.has(key) || key === typing))
      .map(([key, s]) => ({
        label: JSON.stringify(key),
        apply: hasColon ? JSON.stringify(key) : `${JSON.stringify(key)}: `,
        type: 'property',
        detail: describe(s),
        info: s.doc,
        boost: s.required ? 1 : 0,
      }));
    // Replace through a closing quote the editor auto-inserted after the cursor, if any.
    const to = state.sliceDoc(pos, pos + 1) === '"' && word?.text.startsWith('"') && !word.text.endsWith('"') ? pos + 1 : pos;
    return options.length ? { from, to, options, validFor: /^"?[\w-]*"?$/ } : null;
  }

  const nameNode = prop!.getChild('PropertyName');
  const key = nameNode ? unquote(state, nameNode) : '';
  const propSpec = spec[key] ?? spec['*'];
  if (!propSpec) return null;
  const options = valueOptions(state, propSpec, key, path, root);
  const to = state.sliceDoc(pos, pos + 1) === '"' && word?.text.startsWith('"') && !word.text.endsWith('"') ? pos + 1 : pos;
  return options.length ? { from, to, options, validFor: /^"?[\w-]*"?$/ } : null;
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

/** `layers[1].paint.line-width` → `['layers', 1, 'paint', 'line-width']`; undefined if the message has no path prefix. */
export function parseErrorPath(message: string): { path: Segment[]; text: string } | undefined {
  const m = /^((?:[^\s.[\]:]+)(?:\[\d+\]|\.[^\s.[\]:]+)*): (.*)$/s.exec(message);
  if (!m) return undefined;
  const path: Segment[] = [];
  for (const part of m[1].matchAll(/([^\s.[\]]+)|\[(\d+)\]/g)) path.push(part[2] !== undefined ? Number(part[2]) : part[1]);
  return { path, text: m[2] };
}

/** The deepest node of the document along `path`: the Property for a key, the element for an array index. */
function nodeAtPath(state: EditorState, root: SyntaxNode | null | undefined, path: Segment[]): SyntaxNode | undefined {
  let current: SyntaxNode | null | undefined = root;
  let found: SyntaxNode | undefined;
  for (const seg of path) {
    if (!current) break;
    if (typeof seg === 'string' && current.name === 'Object') {
      const prop = objectProps(state, current).get(seg);
      if (!prop) break;
      found = prop;
      current = propertyValue(prop);
    } else if (typeof seg === 'number' && current.name === 'Array') {
      const item = arrayItems(current)[seg];
      if (!item) break;
      found = item;
      current = item;
    } else break;
  }
  return found;
}

/** Spec-validation diagnostics for a document that already parses as JSON. */
export function styleDiagnostics(state: EditorState): Diagnostic[] {
  const text = state.doc.toString();
  if (!text.trimStart().startsWith('{')) return []; // a style.json URL: nothing to validate here
  let style: unknown;
  try {
    style = JSON.parse(text);
  } catch {
    return []; // syntax errors are jsonParseLinter's job
  }
  const tree = ensureSyntaxTree(state, state.doc.length, 1000) ?? syntaxTree(state);
  const root = tree.topNode.getChild('Object');
  return validateStyleMin(style as Parameters<typeof validateStyleMin>[0]).map((err): Diagnostic => {
    const parsed = parseErrorPath(err.message);
    const node = parsed && nodeAtPath(state, root, parsed.path);
    // Underline just the key for a property; the whole element for an array item.
    const target = node?.name === 'Property' ? (node.getChild('PropertyName') ?? node) : node;
    return {
      from: target?.from ?? 0,
      to: target?.to ?? Math.min(1, state.doc.length),
      severity: err.severity === 'warning' ? 'warning' : 'error',
      message: err.message,
    };
  });
}

const parseLinter = jsonParseLinter();

/** Everything the style editor needs: JSON highlighting, spec completion, and syntax + spec linting. */
export function maplibreStyleExtensions(): Extension[] {
  return [
    json(),
    jsonLanguage.data.of({ autocomplete: styleCompletions }),
    linter((view: EditorView) => {
      if (!view.state.doc.toString().trimStart().startsWith('{')) return [];
      const syntax = parseLinter(view);
      return syntax.length ? syntax : styleDiagnostics(view.state);
    }),
  ];
}
