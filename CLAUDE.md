# deckgl-layer-manager

A React + deck.gl 9.4 web app: a map with a layer-tree side panel. Each layer is a **source** (URL, WMS, WFS, ClickHouse, DuckDB, Protobuf) × a **render kind** (scatterplot, geojson, path, arc, hexagon, heatmap), and the two are independent.

- What the app does for users: [README.md](README.md)
- How the code works and why: [docs/architecture.md](docs/architecture.md). Read the relevant section before touching data loading, accessors, the data filter or widgets.

## Commands

```bash
npm test          # vitest run; tests sit next to modules as *.test.ts
npm run build     # tsc --noEmit + vite build; this is the type-check
npm run dev       # http://localhost:5173
```

Before calling a change done, run `npm test` and `npm run build`. For UI or rendering changes, also check the result in a browser: deck.gl problems (ignored props, stale GPU attributes) don't show up in unit tests.

## Layout

- `src/sources/`: where rows come from. No deck.gl imports.
- `src/layers/`: rows → deck.gl layer (styles, accessors, extensions). No fetching.
- `src/maplibre/`: MapLibre basemap style parsing and the style editor's completion and lint.
- `src/catalog.ts`: per-kind metadata (`RENDER_KINDS`, `SOURCE_KINDS`), `makeLayer`, saved-state `normalize*`.
- `src/data.ts`: `dataStore` fetch/cache plus `normalise` row-shape sniffing.
- `src/state.ts`: reducer and `localStorage`. `src/tree.ts`: pure tree operations.
- `src/components/`: React UI.

Keep logic in the pure `.ts` modules, where it can be unit tested, rather than in components.

## Rules that are easy to break

- **Saved state must keep loading.** The whole state is persisted to `localStorage`. If you change the shape of `LayerNode`, `LayerStyle`, a `*Params` type, the basemap or widget settings, update `normalizeTree` / `normalizeLayerSource` / `normalizeLayerStyle` (`catalog.ts`), `normalizeBasemap` (`layers/deckLayers.ts`) or `withWidgetDefaults` (`widgetCatalog.ts`), and add a test that loads the old shape. New optional fields need a documented "missing means …" default.
- **deck.gl extensions** must be in a layer's props from its first render. Toggle them with props such as `filterEnabled`, never by adding `extensions` later. Any accessor whose inputs change must be listed in `updateTriggers`, or deck.gl won't recompute it.
- **Don't refetch on every frame.** Pan/zoom and Timeline ticks re-render `App`. Query placeholders resolve only when a query runs, and the `dataKey` cache key is the un-interpolated source. Keep it that way.
- **Accessor helpers** go in `ACCESSOR_RUNTIME` (`layers/accessorRuntime.ts`) only. Don't add parameters to the `new Function` call sites.
- **WMS is special:** it has no `render`, no `dataStore` entry and no accessors. Check `kind === 'wms'` wherever you add per-layer behaviour.
- **Opacity** is baked into colour alpha (`resolveColorWithAlpha`), not passed as deck.gl's `opacity` prop.
- **Keep heavy dependencies lazy.** maplibre-gl and `@maplibre/maplibre-gl-style-spec` load only in MapLibre basemap mode (`React.lazy` / `import()`). Never import them at runtime from a module the main bundle reaches, such as `src/maplibre/style.ts` (type imports are fine). Check the chunk list `npm run build` prints.
- **MapLibre basemap** (`docs/architecture.md#basemap`): it draws *under* deck.gl and follows `viewState`. Its worker URL is set explicitly (`setWorkerUrl` + `?worker&url`). If you upgrade maplibre-gl, check the basemap in both `npm run dev` and a production build. `@deck.gl/maplibre` is installed for a possible interleaved mode but not used yet.

## Checklists

**New source kind:** `types.ts` (`SourceKind`, a `*Params` interface, a `LayerNode` field) → `src/sources/<name>.ts` + test → `catalog.ts` (`SOURCE_KINDS`, `normalizeLayerSource`) → `data.ts` (`sourceUrl` for the cache key, a branch in `DataStore.load`) → `layers/featureInfo.ts` (`clickInfoKinds`, if rows should be clickable) → `components/AddLayerDialog.tsx` and `components/LayerSettings.tsx` → README *Data sources* + architecture *Sources* table.

**New render kind:** `types.ts` (`DeckLayerKind`) → `catalog.ts` (`RENDER_KINDS` with style/controls/accessorCapable, `DECK_KINDS`) → `data.ts` (`normalise`, if it needs a new row shape) → `layers/deckLayers.ts` (`toDeckLayer`) → README.

**New style property:** `types.ts` (`LayerStyle`) → every `RENDER_KINDS[*].style` + `neutralStyle` + `normalizeLayerStyle` → `controls` / `accessorCapable` unions → `layers/accessors.ts` → `layers/deckLayers.ts` → `components/LayerSettings.tsx`.

**New widget:** `types.ts` (`WidgetKind`) → `widgetCatalog.ts` (`WIDGET_KINDS`, `WIDGET_KIND_ORDER`). Settings and persistence follow from those automatically.

## Workflow

- Do each feature in its own git worktree / branch (`worktree-<topic>`) and merge it into `main` with a merge commit, as the history does.
- Code comments explain *why* (deck.gl quirks, things found by debugging). Keep them when refactoring.
- **Keep the docs in sync in the same change:** user-visible behaviour goes in README.md, internals and gotchas in docs/architecture.md (including its file map when files are added, renamed or removed), and new rules or checklist steps in this file.
