# Architecture

How the code is organised and why it is built the way it is. For what the app does from a user's point of view, see the [README](../README.md).

Stack: React 19, deck.gl 9.4 (the `@deck.gl/*` submodules, not the umbrella package), dnd-kit, CodeMirror 6, DuckDB-WASM, protobuf.js, maplibre-gl (optional basemap, lazy-loaded). Built with Vite, tested with Vitest, type-checked by `tsc --noEmit` as part of `npm run build`.

## Core idea: source × render kind

A layer is a **source** (`SourceKind`: where rows come from) plus a **render kind** (`DeckLayerKind`: how rows are drawn), and the two are independent. Any non-WMS source can be drawn as any render kind. WMS is the one exception: it has no `render`, because raster tiles draw themselves.

- `src/sources/` holds everything about *where rows come from*: fetching, querying, decoding. It knows nothing about deck.gl.
- `src/layers/` holds everything about *how rows become a deck.gl layer*: style resolution, accessors, extensions. It knows nothing about where the rows came from.
- `src/catalog.ts` brings the two together into one `LayerNode`, and `src/data.ts` orchestrates fetching and caching between them.

## Data flow

```
localStorage ──normalizeTree──▶ state.ts (reducer: tree, basemap, widgets)
                                    │
                          tree.ts renderOrder()          (visible layers, bottom → top)
                                    │
App.tsx ── useEffect ──▶ dataStore.load(layer, queryCtx)  (data.ts)
                                    │  sources/* fetch / query / decode → raw JSON rows
                                    │  normalise(render, json) → LoadedData { shape: geojson | points | paths | arcs }
                                    ▼
                         toDeckLayer(node, { timestamp })  (layers/deckLayers.ts)
                                    │  style → accessors.ts, filter → layerExtensions.ts
                                    ▼
                                <DeckGL layers widgets />
```

- **State** (`state.ts`) is one `useReducer` with `{ tree, basemap, widgets }`, written in full to `localStorage` (`deckgl-layer-manager:v1`) after every change. The Timeline slider's *position* is deliberately kept out of it (it lives in `App.tsx` `useState`), because autoplay would otherwise write to `localStorage` on every tick.
- **Tree** (`tree.ts`) has pure, immutable operations. The top of the list is drawn on top, so `renderOrder` reverses it. A layer is drawn only if it and all its ancestor groups are visible.
- **Data** (`data.ts`) is a small external store (`DataStore` + `useSyncExternalStore`). Data loads only when a layer is first drawn. The cache key (`dataKey`) is `kind | render | [swapXY] | sourceUrl(layer)`, so layers with an identical source *and* render kind share one download and one in-flight promise. `invalidate` (*Reload*) drops the entry. `normalise` sniffs common JSON shapes (GeoJSON, `[lng, lat]` arrays, `lon`/`lat`/`x`/`y` columns, `path`, `from`/`to`, …) into one of four `LoadedData` shapes, depending on the render kind.
- **Rendering** (`layers/deckLayers.ts`) turns `LoadedData` plus a `LayerNode` into a deck.gl layer, switching on `loaded.shape`. WMS layers are a `TileLayer` + `BitmapLayer` built from the node alone. Tile errors (an XML ServiceException instead of an image) are reported through `dataStore.setTileError`.

## Persistence and saved-state compatibility

Users keep their layer trees in `localStorage` across versions, so **every saved shape must keep loading**. On startup:

- `normalizeTree` → `normalizeLayerSource` + `normalizeLayerStyle` (`catalog.ts`) upgrade older shapes. For example, `kind` used to be a render kind (`'scatterplot'`), a ClickHouse layer's render kind used to be nested in `clickhouse.render`, and style properties used to be bare constants before accessors existed.
- `normalizeBasemap` (`layers/deckLayers.ts`) and `withWidgetDefaults` (`widgetCatalog.ts`) fill in missing or invalid basemap and widget settings.

Optional fields that didn't exist in older saves keep a documented "missing means X" default. For example, `WfsParams.outputFormat` missing means `application/json`.

## Sources

| Source | Module | Notes |
| --- | --- | --- |
| URL | `data.ts` (plain `fetch`) | JSON or GeoJSON. |
| WMS | `sources/ogc.ts` | 256px tiles in EPSG:3857. GetCapabilities parsing for the layer picker. |
| WFS | `sources/ogc.ts`, `sources/gml.ts` | EPSG:4326. WFS 2.0.0 uses `TYPENAMES/COUNT`, 1.1.0 uses `TYPENAME/MAXFEATURES`. An XML response is parsed as GML 2 / 3.1 / 3.2 and converted to GeoJSON. Axis order comes from `srsName`, with *Swap X/Y* as a manual override. |
| ClickHouse | `sources/clickhouse.ts` | HTTP interface, `FORMAT JSON`. Credentials go in `X-ClickHouse-User` / `X-ClickHouse-Key` headers, never in the URL. |
| DuckDB | `sources/duckdb.ts` | One lazily created DuckDB-WASM engine (from the jsDelivr CDN), shared by all layers. |
| Protobuf | `sources/protobuf.ts` | protobuf.js with a user-supplied schema. The schema is checked before downloading, gzip is detected by magic bytes, and length-delimited streams are supported. |

### Query placeholders

`sources/queryTemplate.ts` replaces `{{timestamp}}`, `{{timeRangeStart}}`, `{{timeRangeEnd}}` and `{{bboxWest|South|East|North}}` in ClickHouse and DuckDB queries. Double braces avoid a clash with ClickHouse's `{name:Type}` parameters. `App.tsx` builds the `QueryTemplateContext` (the Timeline position or "now", plus the current viewport bounds), but placeholders are resolved **only when a query actually runs** (first load, *Test query*, *Reload*). The cache key is the *un-interpolated* query text, so panning or dragging the Timeline never triggers a refetch.

### DuckDB decimals

DuckDB infers a bare literal such as `-122.27` as `DECIMAL(5,2)`. Arrow's raw decimal representation needs its scale applied, otherwise the value is off by orders of magnitude. `tableToRows` converts Decimal, Int64 and Uint64 values to plain JS numbers before rows are sniffed.

## Styles and accessors

Each style property (`color`, `opacity`, `radius`, `lineWidth`, `lineColor`) is a `PropertyValue<T>` with `{ mode, value, code }`. Both `value` and `code` are always kept, so switching modes loses nothing.

- `RENDER_KINDS[kind].controls` / `.accessorCapable` (`catalog.ts`) decide which controls a render kind shows and which of them can be accessors. Aggregation layers (hexagon, heatmap) and WMS get none.
- `layers/accessors.ts` compiles the code with `new Function`. A bare expression gets an implicit `return`. `properties` and `d` are in scope. A throwing or invalid accessor falls back to the last constant value and shows the error inline.
- deck.gl's layer-level `opacity` is a constant, so per-row opacity is **baked into the alpha channel** of the fill and line colours (`resolveColorWithAlpha`).
- `layers/accessorRuntime.ts` exports `ACCESSOR_RUNTIME` (`hash`, `numberToColor`, `numberToGrayscale`, `numberToRainbow`), which is exposed to every accessor and `getFilterValue` through `with`. To add a helper, add it to that object: the two `new Function` call sites don't change.

## Data filter

`layers/layerExtensions.ts` attaches deck.gl's `DataFilterExtension` (with an optional `FilterFadeExtension`) to every vector layer.

- **The extension is attached at creation and toggled with `filterEnabled`.** deck.gl wires an extension's GPU attribute only when a layer is first created. Adding `extensions` in a later props update on the same layer id is silently ignored.
- **`updateTriggers.getFilterValue` is set explicitly** from the filter code, the enabled flag and the resolved range. Without it, deck.gl never recomputes the attribute after the first draw. This was found by instrumenting the compiled accessor in the browser and seeing that it was never called again.
- Range modes: `manual` (a fixed `[min, max]`) or `timeline` (`[timestamp − delay, timestamp]`, recomputed whenever `timestamp` changes).
- `App.tsx` computes `timestamp` inside a `useMemo` that also depends on `drawn`, `basemap` and `storeVersion`. When the Timeline is off, this makes "now" refresh on real edits without becoming a live clock on every pan or zoom frame.

### FilterFadeExtension

`layers/filterFadeExtension.ts` is the app's only hand-written shader. The fragment shader fades opacity from 0 at the range start to 1 at the range end. It keeps its own copy of the per-row filter value, because it can't read `DataFilterExtension`'s internal one, and reads a `[min, max]` uniform. A uniform update is essentially free on every Timeline tick, whereas a JS accessor would need the whole colour buffer recomputed and re-uploaded.

## Basemap

`BasemapConfig.mode` picks how the basemap is drawn:

- **`raster`** (the default, and what every save from before MapLibre support becomes): `basemapLayer` (`layers/deckLayers.ts`) is a deck.gl `TileLayer` of XYZ tiles, the bottom-most deck.gl layer.
- **`maplibre`**: `components/MapLibreBasemap.tsx` creates a `maplibregl.Map` in its own `<div>` *underneath* the deck.gl canvas. It's non-interactive and follows deck.gl's React-controlled `viewState` with `jumpTo`, so the controller, widgets and zoom-to are unchanged. deck.gl's Web Mercator zoom levels match MapLibre's (512px tiles). This is the "overlaid" setup: deck.gl layers always draw above the whole basemap, labels included. Drawing them *between* MapLibre layers would need `@deck.gl/maplibre`'s interleaved `MapboxOverlay`, with MapLibre owning the camera and the WebGL context, which is a larger refactor of `App.tsx`. `@deck.gl/maplibre` is installed but not used yet.

Details that matter:

- **Lazy loading.** `MapLibreBasemap` is a `React.lazy` chunk and the style editor support is a dynamic `import()`, so maplibre-gl (~1 MB) and the style spec (~150 KB) download only once MapLibre mode is used. `src/maplibre/style.ts` (defaults, `parseMaplibreStyle`) is imported by the main bundle, so it must stay free of runtime imports from either package.
- **Worker URL.** maplibre-gl 6 finds its worker relative to its own module URL, which breaks once Vite pre-bundles (dev) or bundles (build) it ("Worker failed to load"). `MapLibreBasemap.tsx` imports `maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url` and passes it to `setWorkerUrl`, with `worker.format: 'es'` in `vite.config.ts`.
- **CSS order.** `maplibre-gl.css` loads with the lazy chunk, after `styles.css`, and sets `.maplibregl-map { position: relative }` on the container. The container's own rule uses two classes (`.map .maplibre-basemap`) to keep winning.
- **Errors.** MapLibre `error` events (style or tile loading) go to `App` state and show as ⚠ on the basemap row. `style.load` clears them.

### Style editor

`src/maplibre/styleEditor.ts` is CodeMirror support built on `@maplibre/maplibre-gl-style-spec`, the same package maplibre-gl validates with, so it follows the installed maplibre-gl version with no hand-maintained JSON Schema:

- **Completion** (`styleCompletions`): the Lezer JSON tree gives the cursor's JSON path (`layers[1].paint`), and `specAtPath` resolves it against the spec reference (`latest`) from `$root`. Some reference entries are lists of variants picked by a sibling value: `paint`/`layout` by the enclosing layer's `"type"`, a source by its own `"type"`. When that value is missing, all variants are merged. It offers keys not yet present, enum values, booleans, and the style's own source ids for a layer's `"source"`. It copes with the broken JSON of a half-typed key.
- **Lint** (`styleDiagnostics`): JSON syntax errors come from `jsonParseLinter`. Otherwise `validateStyleMin` runs, and the path that prefixes each message (`layers[1].paint.line-width: …`) is mapped back onto the tree so the exact key or array item is underlined.
- `components/MapLibreStyleField.tsx` hosts it in `CodeEditor` (through its `extensions` prop) and saves on blur, if `parseMaplibreStyle` accepts the text.

## Widgets

- `widgetCatalog.ts` lists deck.gl's own `@deck.gl/widgets` classes as `{ label, icon, hint, defaultPlacement, create }`. `WIDGET_KIND_ORDER` sets the panel order.
- `ResetViewWidget` is given `INITIAL_VIEW` explicitly, because the map's `viewState` is controlled by React and deck.gl's own `initialViewState` is unset.
- `TimelineWidget` ignores `placement` and always renders full width at the bottom (`'fill'`). The library's default speed looks frozen, so the app defaults to 1 simulated hour per real second.
- The click-to-inspect popup (`layers/featureInfo.ts`) is a deck.gl `InfoWidget` in click mode for the sources in `clickInfoKinds`. The other layers use the hover tooltip in `App.tsx`.

## UI

- `components/LayerPanel.tsx` is the tree UI and dnd-kit drag and drop. Dropping on the top or bottom half of a layer means before or after it. Dropping on the middle of a group header means inside it, and the top quarter of the header means before the group.
- `components/CodeEditor.tsx` is the shared CodeMirror 6 editor for SQL and JS. It is themed with the app's CSS custom properties (`var(--bg)`, …) directly, with no JS dark-mode detection. Dialect-specific or schema-aware completion is not wired up yet.
- `components/QueryField.tsx` shows a one-line preview plus a modal editor for writing and test-running code (SQL queries, and also the `.proto` schema).

## File map

| File | Role |
| --- | --- |
| `src/main.tsx` | React entry point. Loads deck.gl widget CSS and `styles.css`. |
| `src/App.tsx` | Map view state, `queryCtx`/`timestamp`, the data-loading effect, layer and widget assembly, zoom-to, tooltip |
| `src/types.ts` | Layer and group tree model, style, per-source params, filter, basemap, widget types |
| `src/catalog.ts` | `RENDER_KINDS`, `SOURCE_KINDS`, presets, `makeLayer`/`makeGroup`, `normalize*` (saved-state upgrades), `defaultTree` |
| `src/tree.ts` | Pure tree operations (move, insert, ungroup, render order) |
| `src/state.ts` | Reducer, actions, `localStorage` persistence |
| `src/data.ts` | `DataStore` (fetch/cache, via `src/sources/`), `normalise` row sniffing, extents |
| `src/duration.ts` | `Duration` ↔ ms helpers |
| `src/widgetCatalog.ts` | Widget catalog, default and saved widget settings |
| `src/maplibre/style.ts` | MapLibre example style, URL-or-JSON parsing (no runtime maplibre imports) |
| `src/maplibre/styleEditor.ts` | CodeMirror completion and lint for style JSON, from the MapLibre style spec |
| `src/sources/ogc.ts` | WMS GetMap / WFS GetFeature URLs, GetCapabilities parsing |
| `src/sources/gml.ts` | WFS GML → GeoJSON |
| `src/sources/clickhouse.ts` | ClickHouse HTTP query URL and fetch |
| `src/sources/duckdb.ts` | Lazy DuckDB-WASM engine, query, Arrow → rows |
| `src/sources/protobuf.ts` | Fetch, gunzip and decode a protobuf file |
| `src/sources/queryTemplate.ts` | `{{placeholder}}` interpolation |
| `src/layers/deckLayers.ts` | Node → deck.gl layer, WMS tiles, raster basemap, `normalizeBasemap` |
| `src/layers/accessors.ts` | Compile and resolve style accessors |
| `src/layers/accessorRuntime.ts` | `ACCESSOR_RUNTIME` helpers |
| `src/layers/colors.ts` | Hex ↔ RGB(A) |
| `src/layers/layerExtensions.ts` | Data-filter props and extensions |
| `src/layers/filterFadeExtension.ts` | Fade-across-range GPU shader |
| `src/layers/featureInfo.ts` | Click-to-inspect popup |
| `src/components/LayerPanel.tsx` | Tree UI, drag and drop |
| `src/components/LayerSettings.tsx` | Inline per-layer settings |
| `src/components/BasemapSettings.tsx` | Basemap row and settings (raster fields, or the MapLibre style field) |
| `src/components/MapLibreBasemap.tsx` | MapLibre map under the deck.gl canvas, following its view state (lazy) |
| `src/components/MapLibreStyleField.tsx` | MapLibre style editor field |
| `src/components/AddLayerDialog.tsx` | Add-layer dialog |
| `src/components/ProtobufFields.tsx` | Protobuf fields shared by the dialog and settings |
| `src/components/WfsFormatSelect.tsx` | WFS output-format select (GeoJSON / GML / server-listed formats) |
| `src/components/QueryField.tsx` | Code preview and modal editor with a test run |
| `src/components/CodeEditor.tsx` | Shared CodeMirror 6 editor |
| `src/components/WidgetsPanel.tsx` | Widgets dropdown |

Tests sit next to their modules (`*.test.ts`). Tests that need a DOM (`DOMParser`, …) opt in with `// @vitest-environment jsdom`.
