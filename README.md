# deck.gl Layer Manager

A small web app: a deck.gl map with a side panel to manage layers.

- **Add layers**: a layer is a *source* (where its rows come from) plus a *render kind* (how they're drawn) — independent of each other. Sources: a plain CORS-enabled JSON/GeoJSON **URL**, **WMS**, **WFS**, **ClickHouse** (a SQL query against the HTTP interface), **DuckDB** (a SQL query run in-browser by DuckDB-WASM — no server, no credentials) or **Protobuf** (a binary protobuf file at a URL, decoded in-browser with a `.proto` schema you paste in). Render kinds: Scatterplot, GeoJSON, Path, Arc, Hexagon bins, Heatmap — picked via the same *Render as* control regardless of source (WMS is the one exception: raster tiles render themselves, no render kind to pick). For WMS and WFS, "Get layers" / "Get feature types" reads the service's GetCapabilities so you can pick from a list; for ClickHouse and DuckDB, "Test query" runs the SQL without adding a layer; for Protobuf, "Test decode" downloads and decodes the file without adding a layer. *Render as* stays editable after a layer is added, for every source.
- **Show and hide**: every layer and group has a checkbox. A layer is drawn only if it and all of its parent groups are checked. The header has *All* / *None* buttons, and each group has ☑ / ☐ buttons to check or uncheck all of its layers.
- **Group and ungroup**: use *+ Group*, then drag layers onto it. Groups can be nested. ⇱ ungroups (keeps the layers) and ✕ deletes the group with its layers.
- **Reorder** with drag and drop (the ⋮⋮ handle):
  - drop on the top or bottom half of a layer to go before or after it;
  - drop on the middle of a group header to go inside it (the top quarter of the header places the item before the group);
  - use the "Move to bottom" zone that shows up while you drag to go to the end of the top level.
  - Like most GIS tools, **the top of the list is drawn on top**.
- **Per-layer settings** (⚙): opacity, fill colour, radius, line width and line/stroke colour — each either a fixed value or a per-row JS accessor you write — data or service URL, WMS layers/format/version, WFS type/max features/axis swap/output format, ClickHouse query/render kind/database/credentials, DuckDB query/render kind, Protobuf schema/message type/rows field/delimited, a **data filter** (with a JS `getFilterValue` you write and a manual or Timeline-relative range), and Reload.
- **Zoom to** (⌖) a layer or a whole group. Rename a layer or group by double-clicking its name.
- The side panel is **resizable**: drag its bottom-right corner (240–720px) to make room for longer names or a wide code editor.
- **Basemap**: a row at the top of the layer tree, styled like a layer — a checkbox to show/hide it and a ⚙ to configure it: either **XYZ raster tiles** (tile URL, max zoom, attribution; defaults to OpenStreetMap's own tiles) or a **MapLibre style** (vector or raster), given as a style.json URL or as the style JSON itself, edited with autocompletion and validation (see [MapLibre basemap](#maplibre-basemap)).
- **Saved automatically**: the layer tree, basemap and widgets are saved in your browser (`localStorage`). **Reset demo** brings back the sample layers and the default basemap.
- **Widgets**: the *Widgets* button (top right) toggles deck.gl's own map widgets on and off — Zoom, Compass, Reset view, Gimbal, Fullscreen, Screenshot, Widget theme (light/dark), Loading indicator, Scale bar, Timeline — each with its own corner placement.

See [EXAMPLES.md](EXAMPLES.md) for worked examples with French open data, and [docs/architecture.md](docs/architecture.md) for how the code works.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests
npm run build    # type-check + production build in dist/
```

## Docker

The image builds the app with Node, then serves the compiled `dist/` with nginx on port 8080. nginx runs as a non-root user (`nginxinc/nginx-unprivileged`):

```bash
docker build -t deckgl-layer-manager .
docker run --rm -p 8080:8080 deckgl-layer-manager   # http://localhost:8080
```

[k8s.yaml](k8s.yaml) deploys it to Kubernetes: a Deployment, Service and Ingress, plus a 1Gi PVC mounted on `/files/` for datasets (edit the image, host and class names first).

`nginx.conf` caches the hashed files in `/assets` for a year and makes the browser revalidate `index.html`, so a new deployment shows up on the next reload. It also serves a `/files/` directory, for sharing datasets with DuckDB queries (see [EXAMPLES.md](EXAMPLES.md)).

### Publishing to Docker Hub

`.github/workflows/docker.yml` runs the tests and the build, then builds a `linux/amd64` + `linux/arm64` image:

- a push to `main` publishes `latest` and `sha-<commit>`;
- a `vX.Y.Z` tag publishes `X.Y.Z`, `X.Y` and `X`;
- a pull request only builds the image, without pushing it.

In the GitHub repository, go to *Settings → Secrets and variables → Actions* and set:

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `DOCKERHUB_USERNAME` | Docker Hub user or organisation |
| Secret | `DOCKERHUB_TOKEN` | Docker Hub access token with *Read & Write* scope |
| Variable (optional) | `DOCKERHUB_IMAGE` | Repository name, `deckgl-layer-manager` by default |

## MapLibre basemap

In the basemap's ⚙ settings, set *Type* to *MapLibre style* and enter either:

- a **style.json URL**, e.g. `https://tiles.openfreemap.org/styles/liberty`, or
- the **style JSON** itself, following the [MapLibre style spec](https://maplibre.org/maplibre-style-spec/). *Example style* fills in a small keyless one (OpenFreeMap vector tiles) to start from.

The editor suggests what's valid where the cursor is: root keys, source and layer keys, layer and source `type`s, the `paint` and `layout` properties of the layer's own type (`line-*` in a line layer, `fill-*` in a fill layer, …), enum values such as `"line-cap"`, and the style's own source ids for a layer's `"source"`. Suggestions show up as you type, or with Ctrl+Space. Spec errors are underlined; hover one to read it. The style is applied when you leave the editor.

Your layers always draw above the whole MapLibre basemap, labels included. MapLibre shows its sources' attribution itself, bottom right. Symbol layers (labels, icons) need `glyphs` (and usually `sprite`) in the style, like in any MapLibre style.

## Data sources

The browser fetches every service directly, so **services must send CORS headers** (ClickHouse: `add_http_cors_header` in its config, or a reverse proxy in front of it). Otherwise the layer shows "Network or CORS error". DuckDB has no such requirement for its own engine, but files it reads over HTTP still need CORS.

Data only loads when a layer is first shown, and layers with the same source and render kind share one download.

- **URL**: any CORS-enabled JSON or GeoJSON, shaped to match the render kind — GeoJSON, `[lng, lat]` arrays, objects with `lon`/`lat` (or `lng`/`latitude`/`x`/`y`), a `path` array for Path, `from`/`to` for Arc.
- **WMS**: requested as 256px tiles in EPSG:3857. If the server returns an error instead of an image, its message shows as ⚠ on the layer.
- **WFS**: requested in EPSG:4326 (WFS 2.0.0 or 1.1.0), as GeoJSON by default. For servers that only return XML, set *Output format* to *GML / XML (server default)* or to one of the formats the server lists; "Get feature types" picks GML automatically when the server offers no JSON format. GML 2, 3.1 and 3.2 are supported. If features look mirrored, tick *Swap X/Y*.
- **ClickHouse**: runs your `SELECT` against the [HTTP interface](https://clickhouse.com/docs/interfaces/http). Username and password are sent as headers, not in the URL. Result rows are read like URL data above, according to the layer's *Render as* kind.
- **DuckDB**: runs your `SELECT` entirely in the browser via [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview.html) — no server, no credentials. The engine (a few MB) is downloaded from jsDelivr on first use. Rows are read like ClickHouse's. DuckDB can read files over HTTP, e.g. `FROM read_csv('https://…/data.csv')`.
- **Protobuf**: downloads a binary file and decodes it with [protobuf.js](https://github.com/protobufjs/protobuf.js). Paste the `.proto` schema (proto2 or proto3) the file was encoded with and name its root *Message type* (fully qualified, e.g. `mypkg.Dataset`; the field suggests every type in the schema). Field names are kept as written, int64 fields decode as numbers, enums as their names and bytes as base64. A `message Point { double lon = 1; double lat = 2; … }` draws as a Scatterplot as-is.
  - *Rows field* is a dotted path to the repeated field holding the rows (e.g. `points` or `data.points`). Left empty, it picks the message's only repeated field if there is exactly one; otherwise the whole message is used.
  - *Length-delimited stream* reads the file as a sequence of varint-length-prefixed messages (protobuf.js `encodeDelimited`, Java `writeDelimitedTo`, …), one message per row. If *Rows field* is set too, it's read from each message and the results are concatenated.
  - A gzipped file (`.pb.gz`) is decompressed automatically.

### Query placeholders (ClickHouse and DuckDB)

These are replaced with numbers before the query runs:

| Placeholder | Value |
| --- | --- |
| `{{timestamp}}` | The Timeline's position, or "now" if the Timeline is off (epoch ms) |
| `{{timeRangeStart}}`, `{{timeRangeEnd}}` | The Timeline's range, or "now" if it's off (epoch ms) |
| `{{bboxWest}}`, `{{bboxSouth}}`, `{{bboxEast}}`, `{{bboxNorth}}` | The current map extent, in degrees |

For example, `WHERE lon BETWEEN {{bboxWest}} AND {{bboxEast}} AND lat BETWEEN {{bboxSouth}} AND {{bboxNorth}}` only fetches what's visible. Placeholders are resolved when the query runs (first load, *Test query*, *Reload*) — panning the map or moving the Timeline doesn't re-run it; click *Reload* to refresh.

## Styling with accessors

Fill colour, opacity, radius, line width and line colour each have a *Value* / *Accessor* switch (except for Hexagon, Heatmap and WMS layers, which have no individual rows to style). *Accessor* turns the control into a JS function body that runs once per row: `properties` is the row's properties, `d` the raw row. A bare expression is returned automatically. It must return a number (opacity, radius, line width) or a hex colour string like `"#ff8800"`. If it throws, the layer falls back to the fixed value and shows the error. Switching back and forth keeps both the value and the code.

Every accessor (and `getFilterValue`, below) can also call:

- **`hash(...values)`** — a stable 32-bit unsigned integer from any values, to map a category to a number.
- **`numberToColor(value, min?, max?)`** — a colour from cold to hot across `[min, max]` (default `0..1`), clamped. E.g. `numberToColor(hash(properties.category), 0, 2**32)` gives each category a stable colour.
- **`numberToGrayscale(value, min?, max?)`** — the same, from black to white.
- **`numberToRainbow(value, min?, max?)`** — sweeps the whole hue circle; `min` and `max` map to the same colour.

## Data filter

Every non-WMS layer can hide rows on the GPU. `getFilterValue` is a JS function body that runs per row (`properties` in scope) and must return a number; rows whose value falls inside the range are shown. The range is either:

- **Manual** — a fixed [min, max]; *Set range from data* suggests one from the loaded rows.
- **Timeline-relative** — a *Delay* (value + unit); the range is `[timestamp − delay, timestamp]`, following the Timeline's position (or "now" if it's off). Typically `getFilterValue` returns the row's own time field, e.g. `properties.event_time`.

**Fade opacity across range** (optional) makes rows fade from transparent at the start of the range to opaque at its end, which works well with the Timeline's auto-play.

## Timeline

The Timeline widget is a time slider, always full width at the bottom of the map. Configure it in the Widgets panel: *From* / *To* (or *Last 24h*), *Step* (how far each auto-play tick or arrow-key press moves), *Interval* (ms between ticks) and auto-play. The default speed is 1 simulated hour per second. Its position drives Timeline-relative data filters and the query placeholders above. With the Timeline off, these use "now", taken when a layer is rebuilt — not a live clock.

Demo data: [deck.gl-data](https://github.com/visgl/deck.gl-data) (BART, SF bike parking), terrestris OSM WMS, and IGN Géoplateforme WFS (French regions).
