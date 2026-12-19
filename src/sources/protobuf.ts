import protobuf from 'protobufjs';
import type { ProtobufParams } from '../types';

/**
 * Protobuf isn't self-describing, so the user supplies the `.proto` schema text alongside the
 * file's URL. Parsed with `keepCase` so field names stay exactly as written in the schema (e.g.
 * `lon`/`lat`, `source_position`) — `data.ts`'s row-shape sniffing matches on those names.
 */
function lookupType(p: ProtobufParams): protobuf.Type {
  let root: protobuf.Root;
  try {
    root = protobuf.parse(p.schema, { keepCase: true }).root;
  } catch (e) {
    throw new Error(`Invalid .proto schema: ${e instanceof Error ? e.message : String(e)}`);
  }
  const name = p.messageType.trim();
  if (!name) throw new Error('Message type is required');
  try {
    return root.lookupType(name);
  } catch {
    const known = listMessageTypes(root);
    throw new Error(`Message type "${name}" not found in schema${known.length ? ` (found: ${known.join(', ')})` : ''}`);
  }
}

function listMessageTypes(ns: protobuf.NamespaceBase): string[] {
  return ns.nestedArray.flatMap((n) => [
    ...(n instanceof protobuf.Type ? [n.fullName.replace(/^\./, '')] : []),
    ...(n instanceof protobuf.Namespace || n instanceof protobuf.Type ? listMessageTypes(n) : []),
  ]);
}

/** Every message type declared in `schema`, fully qualified — to suggest a value for `messageType`. Empty if the schema doesn't parse. */
export function protobufMessageTypes(schema: string): string[] {
  try {
    return listMessageTypes(protobuf.parse(schema, { keepCase: true }).root);
  } catch {
    return [];
  }
}

/** Plain JS values throughout: int64 as number, enums as their names, bytes as base64 — what row-shape sniffing and the info popup expect. */
const TO_OBJECT: protobuf.IConversionOptions = { longs: Number, enums: String, bytes: String, defaults: true, arrays: true, oneofs: true };

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/**
 * The rows to hand to `normalise`: `rowsField` (a dotted path) inside the decoded message if set;
 * else, if the message has exactly one repeated field, that field (the common `message Dataset {
 * repeated Row rows = 1; }` wrapper); else the message itself (e.g. one shaped like GeoJSON).
 */
function pickRows(message: Record<string, unknown>, rowsField: string): unknown {
  if (rowsField) {
    const rows = getPath(message, rowsField);
    if (rows === undefined) throw new Error(`Field "${rowsField}" not found in the decoded message`);
    return rows;
  }
  const arrays = Object.values(message).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0] : message;
}

/** Decodes a protobuf payload into the JSON-ish rows `data.ts` normalises. Exposed for tests. */
export function decodeProtobuf(bytes: Uint8Array, p: ProtobufParams): unknown {
  const type = lookupType(p);
  const rowsField = (p.rowsField ?? '').trim();
  const toObject = (m: protobuf.Message) => type.toObject(m, TO_OBJECT);

  if (p.delimited) {
    // A stream of varint-length-prefixed messages, each one a row (or, with `rowsField`, holding rows).
    const reader = protobuf.Reader.create(bytes);
    const messages: Array<Record<string, unknown>> = [];
    while (reader.pos < reader.len) messages.push(toObject(type.decodeDelimited(reader)));
    if (!rowsField) return messages;
    return messages.flatMap((m) => {
      const rows = getPath(m, rowsField);
      return Array.isArray(rows) ? rows : rows === undefined ? [] : [rows];
    });
  }
  return pickRows(toObject(type.decode(bytes)), rowsField);
}

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Fetches a binary protobuf file (gzipped or not) and decodes it with the layer's schema. */
export async function fetchProtobufRows(url: string, p: ProtobufParams): Promise<unknown> {
  // Parse the schema first: a typo there shouldn't cost a (possibly large) download to find out.
  lookupType(p);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  let bytes: Uint8Array = new Uint8Array(await res.arrayBuffer());
  // A `.pb.gz` served as-is, without `Content-Encoding: gzip` (which the browser would undo itself).
  if (isGzip(bytes)) bytes = await gunzip(bytes);
  try {
    return decodeProtobuf(bytes, p);
  } catch (e) {
    throw new Error(`Protobuf decode failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Not a real URL: the cache key (see `data.ts`) — the same file decoded with a different schema/type/path is a different dataset. */
export function protobufKey(url: string, p: ProtobufParams): string {
  return `${url}|${p.messageType.trim()}|${(p.rowsField ?? '').trim()}|${p.delimited ? 'delimited|' : ''}${p.schema}`;
}

/** For the schema editor's "Test decode": the rows as table records (a non-object row becomes `{ value }`). */
export async function previewProtobufRows(url: string, p: ProtobufParams): Promise<{ data: Array<Record<string, unknown>>; rows: number }> {
  const decoded = await fetchProtobufRows(url, p);
  const list = Array.isArray(decoded) ? decoded : [decoded];
  const data = list.map((r) => (r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, unknown>) : { value: r }));
  return { data, rows: data.length };
}
