import { useId } from 'react';
import { previewProtobufRows, protobufMessageTypes } from '../sources/protobuf';
import type { QueryTemplateContext } from '../sources/queryTemplate';
import type { ProtobufParams } from '../types';
import { QueryField } from './QueryField';

export const SAMPLE_PROTO_SCHEMA = `syntax = "proto3";

message Point {
  double lon = 1;
  double lat = 2;
  string name = 3;
}

message Dataset {
  repeated Point points = 1;
}
`;

const SCHEMA_HINT = (
  <>
    The <code>.proto</code> schema the file was encoded with (proto2 or proto3). Field names are kept exactly as written, and rows are
    interpreted like any other source's — e.g. <code>lon</code>/<code>lat</code> fields for Scatterplot, a <code>path</code> for Path. int64
    fields decode as numbers, enums as their names, bytes as base64. <em>Test decode</em> downloads the file and decodes it with the schema
    above, without saving it.
  </>
);

interface Props {
  /** the file's URL — for "Test decode" */
  url: string;
  params: ProtobufParams;
  onChange: (patch: Partial<ProtobufParams>) => void;
  queryCtx: QueryTemplateContext;
}

/**
 * The Protobuf-specific fields (schema, message type, rows field, delimited), shared by the add-layer
 * dialog and a layer's settings. Text inputs commit on blur so a layer doesn't re-download its file
 * on every keystroke.
 */
export function ProtobufFields({ url, params, onChange, queryCtx }: Props) {
  const typesListId = useId();
  const messageTypes = protobufMessageTypes(params.schema);
  return (
    <>
      <QueryField
        label=".proto schema"
        language="plain"
        hint={SCHEMA_HINT}
        runLabel="Test decode"
        saveLabel="Use this schema"
        query={params.schema}
        onSave={(schema) => onChange({ schema })}
        queryCtx={queryCtx}
        run={(schema) => previewProtobufRows(url, { ...params, schema })}
      />
      <div className="field-row">
        <label className="field">
          <span>Message type</span>
          <input
            list={typesListId}
            defaultValue={params.messageType}
            key={params.messageType}
            placeholder={messageTypes[messageTypes.length - 1] ?? 'mypkg.Dataset'}
            onBlur={(e) => onChange({ messageType: e.currentTarget.value.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <datalist id={typesListId}>
            {messageTypes.map((t) => <option key={t} value={t} />)}
          </datalist>
        </label>
        <label className="field" title="Dotted path to the repeated field holding the rows. Empty: the message's only repeated field, if it has exactly one.">
          <span>Rows field</span>
          <input
            defaultValue={params.rowsField ?? ''}
            key={params.rowsField}
            placeholder="auto"
            onBlur={(e) => onChange({ rowsField: e.currentTarget.value.trim() || undefined })}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </label>
      </div>
      <label className="check" title="The file is a stream of varint-length-prefixed messages, each one a row">
        <input type="checkbox" checked={!!params.delimited} onChange={(e) => onChange({ delimited: e.target.checked })} />
        Length-delimited stream (one message per row)
      </label>
    </>
  );
}
