import { useEffect, useRef } from 'react';
import { Map as MaplibreMap, setWorkerUrl, type ErrorEvent as MaplibreErrorEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// maplibre-gl 6 finds its worker relative to its own module URL, which no longer holds once Vite has
// pre-bundled (dev) or bundled (build) it: let Vite build the worker as its own chunk and say where.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { MapViewState } from '@deck.gl/core';
import { parseMaplibreStyle } from '../maplibre/style';

setWorkerUrl(maplibreWorkerUrl);

interface Props {
  /** `BasemapConfig.maplibreStyle`: a style.json URL or style JSON text */
  style: string;
  viewState: MapViewState;
  /** latest MapLibre error (style or tile load), or undefined once a style loads cleanly */
  onError: (message: string | undefined) => void;
}

/**
 * A MapLibre GL map drawn in its own canvas *underneath* deck.gl's, as the basemap. It's
 * non-interactive and simply follows deck.gl's (React-controlled) view state, so the rest of the app
 * — controller, widgets, zoom-to — is unchanged; deck.gl's Web Mercator zoom levels are the same as
 * MapLibre's (512px tiles). The trade-off of this "overlaid" setup is that deck.gl layers always
 * draw above the whole basemap, labels included; drawing them *between* MapLibre layers would need
 * `@deck.gl/maplibre`'s interleaved `MapboxOverlay`, with MapLibre owning the camera instead.
 *
 * Loaded lazily (React.lazy in App.tsx): maplibre-gl is only downloaded once a MapLibre basemap is shown.
 */
export default function MapLibreBasemap({ style, viewState, onError }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MaplibreMap | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const camera = (v: MapViewState) => ({ center: [v.longitude, v.latitude] as [number, number], zoom: v.zoom, bearing: v.bearing ?? 0, pitch: v.pitch ?? 0 });

  useEffect(() => {
    const map = new MaplibreMap({
      container: containerRef.current!,
      style: { version: 8, sources: {}, layers: [] },
      interactive: false,
      attributionControl: { compact: false },
      // deck.gl allows a steeper pitch and lower zoom than MapLibre's defaults; don't let the two drift apart.
      maxPitch: 85,
      minZoom: -2,
      ...camera(viewState),
    });
    map.on('error', (e: MaplibreErrorEvent) => onErrorRef.current(e.error?.message ?? 'MapLibre error'));
    map.on('style.load', () => onErrorRef.current(undefined));
    mapRef.current = map;
    return () => {
      mapRef.current = null;
      map.remove();
    };
    // Created once; style and camera updates go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const parsed = parseMaplibreStyle(style);
    // diff: false: a user-edited style is often a different style altogether, and diffing against one
    // that's still loading only logs a warning before rebuilding anyway.
    if (parsed.ok) mapRef.current?.setStyle(parsed.style, { diff: false });
    else onErrorRef.current(parsed.error);
  }, [style]);

  useEffect(() => {
    mapRef.current?.jumpTo(camera(viewState));
  }, [viewState]);

  return <div ref={containerRef} className="maplibre-basemap" />;
}
