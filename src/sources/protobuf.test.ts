import protobuf from 'protobufjs';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { _normaliseForTests as normalise } from '../data';
import { decodeProtobuf, fetchProtobufRows, protobufKey, protobufMessageTypes } from './protobuf';

const SCHEMA = `
syntax = "proto3";
package demo;
enum Kind { UNKNOWN = 0; STATION = 1; }
message Point { double lon = 1; double lat = 2; string name = 3; int64 riders = 4; Kind kind = 5; }
message Dataset { string title = 1; repeated Point points = 2; }
message Wrapper { Dataset data = 1; repeated string tags = 2; }
`;

const root = protobuf.parse(SCHEMA, { keepCase: true }).root;
const encode = (type: string, obj: object) => {
  const t = root.lookupType(type);
  // Copy into an ArrayBuffer-backed array: Response's BodyInit rejects Uint8Array<ArrayBufferLike>.
  return new Uint8Array(t.encode(t.fromObject(obj)).finish());
};
const points = [
  { lon: -122.27, lat: 37.8, name: 'Oakland', riders: 9007199254740, kind: 'STATION' },
  { lon: -122.42, lat: 37.77, name: 'SF', riders: 3, kind: 'UNKNOWN' },
];

describe('decodeProtobuf', () => {
  it("auto-picks a message's only repeated field as the rows, with int64 as number and enums as names", () => {
    const bytes = encode('demo.Dataset', { title: 'BART', points });
    expect(decodeProtobuf(bytes, { schema: SCHEMA, messageType: 'demo.Dataset' })).toEqual(points);
  });

  it('follows a dotted rowsField path', () => {
    const bytes = encode('demo.Wrapper', { data: { points }, tags: ['a', 'b'] });
    expect(decodeProtobuf(bytes, { schema: SCHEMA, messageType: 'demo.Wrapper', rowsField: 'data.points' })).toEqual(points);
  });

  it('returns the whole message when there is no single repeated field to pick', () => {
    const bytes = encode('demo.Point', points[0]);
    expect(decodeProtobuf(bytes, { schema: SCHEMA, messageType: 'demo.Point' })).toEqual(points[0]);
  });

  it('decodes a length-delimited stream, one message per row', () => {
    const w = protobuf.Writer.create();
    const t = root.lookupType('demo.Point');
    for (const p of points) t.encodeDelimited(t.fromObject(p), w);
    expect(decodeProtobuf(w.finish(), { schema: SCHEMA, messageType: 'demo.Point', delimited: true })).toEqual(points);
  });

  it('flattens rowsField across a delimited stream', () => {
    const w = protobuf.Writer.create();
    const t = root.lookupType('demo.Dataset');
    t.encodeDelimited(t.fromObject({ points: [points[0]] }), w);
    t.encodeDelimited(t.fromObject({ points: [points[1]] }), w);
    expect(decodeProtobuf(w.finish(), { schema: SCHEMA, messageType: 'demo.Dataset', delimited: true, rowsField: 'points' })).toEqual(points);
  });

  it('feeds straight into row normalisation (lon/lat fields → scatterplot points)', () => {
    const rows = decodeProtobuf(encode('demo.Dataset', { points }), { schema: SCHEMA, messageType: 'demo.Dataset' });
    const loaded = normalise('scatterplot', rows, false);
    expect(loaded.shape === 'points' && loaded.data.map((d) => d.position)).toEqual([[-122.27, 37.8], [-122.42, 37.77]]);
  });

  it('names the known message types when the requested one is missing', () => {
    expect(() => decodeProtobuf(new Uint8Array(), { schema: SCHEMA, messageType: 'Nope' })).toThrow(/demo\.Dataset/);
  });

  it('reports a schema syntax error', () => {
    expect(() => decodeProtobuf(new Uint8Array(), { schema: 'message {', messageType: 'X' })).toThrow(/Invalid \.proto schema/);
  });

  it('reports a missing rowsField', () => {
    const bytes = encode('demo.Dataset', { points });
    expect(() => decodeProtobuf(bytes, { schema: SCHEMA, messageType: 'demo.Dataset', rowsField: 'rows' })).toThrow(/"rows" not found/);
  });
});

describe('protobufMessageTypes', () => {
  it('lists every message type, fully qualified', () => {
    expect(protobufMessageTypes(SCHEMA)).toEqual(['demo.Point', 'demo.Dataset', 'demo.Wrapper']);
  });

  it('is empty for an unparseable schema', () => {
    expect(protobufMessageTypes('message {')).toEqual([]);
  });
});

describe('protobufKey', () => {
  it('differs when anything that changes the decoded rows differs', () => {
    const base = { schema: SCHEMA, messageType: 'demo.Dataset' };
    const keys = new Set([
      protobufKey('u', base),
      protobufKey('v', base),
      protobufKey('u', { ...base, messageType: 'demo.Wrapper' }),
      protobufKey('u', { ...base, rowsField: 'points' }),
      protobufKey('u', { ...base, delimited: true }),
      protobufKey('u', { ...base, schema: SCHEMA + ' ' }),
    ]);
    expect(keys.size).toBe(6);
  });
});

describe('fetchProtobufRows', () => {
  afterEach(() => vi.unstubAllGlobals());
  const params = { schema: SCHEMA, messageType: 'demo.Dataset' };

  it('decodes a downloaded file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(encode('demo.Dataset', { points }))));
    expect(await fetchProtobufRows('https://example.com/d.pb', params)).toEqual(points);
  });

  it('gunzips a .pb.gz served without Content-Encoding', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(gzipSync(encode('demo.Dataset', { points })))));
    expect(await fetchProtobufRows('https://example.com/d.pb.gz', params)).toEqual(points);
  });

  it('reports an HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404, statusText: 'Not Found' })));
    await expect(fetchProtobufRows('https://example.com/d.pb', params)).rejects.toThrow('HTTP 404 Not Found');
  });

  it("doesn't download anything when the schema is invalid", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchProtobufRows('https://example.com/d.pb', { ...params, messageType: 'Nope' })).rejects.toThrow(/not found/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
