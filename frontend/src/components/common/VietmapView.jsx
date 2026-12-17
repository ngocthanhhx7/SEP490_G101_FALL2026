import { createWalker, moveWalker } from './walk-marker.js';
import { useEffect, useRef, useState } from 'react';
import { loadVietmap, loadVietmapStyle, mapRequest } from '../../services/vietmap-display.js';
import { Button } from '../ui/index.js';
import './vietmap-view.css';

const valid = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
const hanoiCenter = [105.85, 21.03];

export function VietmapView({
  coordinates,
  walk = false,
  homeCoordinates = null,
  overlayMessage = '',
  overlayMessageCode = undefined,
  onSelect,
  disabled = false,
  label = 'Bản đồ địa chỉ',
  loadSdk = loadVietmap,
  loadStyle = loadVietmapStyle
}) {
  const trail = useRef([]);
  const container = useRef(null), map = useRef(null), marker = useRef(null), homeMarker = useRef(null), latest = useRef({});
  const [error, setError] = useState(false), [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  latest.current = { coordinates, homeCoordinates, onSelect, disabled };
  useEffect(() => {
    let cancelled = false;
    let instance;
    const select = point => {
      const current = latest.current;
      if (!current.disabled && current.onSelect && valid(point)) current.onSelect(point);
    };
    Promise.all([loadSdk(), loadStyle()]).then(([sdk, style]) => {
      if (cancelled) return;
      const initialCenter = valid(latest.current.coordinates)
        ? latest.current.coordinates
        : valid(latest.current.homeCoordinates)
          ? latest.current.homeCoordinates
          : hanoiCenter;
      const hasInitialPoint = valid(latest.current.coordinates) || valid(latest.current.homeCoordinates);
      instance = new sdk.Map({ container: container.current, style,
        center: initialCenter, zoom: hasInitialPoint ? 15 : 11,
        minZoom: 5, maxZoom: 18, pitch: 0, bearing: 0, maxPitch: 0,
        dragRotate: false, touchPitch: false, pitchWithRotate: false,
        attributionControl: true, vietmapLogo: true, transformRequest: mapRequest });
      map.current = instance;
      instance.touchZoomRotate?.disableRotation();
      instance.addControl(new sdk.NavigationControl({ showCompass: false }), 'top-right');
      marker.current = new sdk.Marker(walk ? { element: createWalker() } : { color: '#c33f52', draggable: Boolean(latest.current.onSelect) && !latest.current.disabled });
      if (valid(latest.current.coordinates)) marker.current.setLngLat(latest.current.coordinates).addTo(instance);
      homeMarker.current = new sdk.Marker({ color: '#4c2a85', draggable: false });
      if (valid(latest.current.homeCoordinates)) homeMarker.current.setLngLat(latest.current.homeCoordinates).addTo(instance);
      marker.current.on('dragend', () => { const point = marker.current.getLngLat(); select([point.lng, point.lat]); });
      instance.on('click', event => select([event.lngLat.lng, event.lngLat.lat]));
      instance.on('load', () => {
        if (cancelled) return;
        setReady(true);
        setError(false);
        instance.resize();
        // Vietmap opens compact attribution by default. Use its own toggle once.
        if (walk) {
          const info = container.current?.querySelector('.vietmapgl-ctrl-attrib-button');
          info?.setAttribute('aria-label', 'Nguồn bản đồ');
          if (info?.closest('.vietmapgl-compact-show')) info.click();
        }
      });
      instance.on('error', () => { if (!cancelled) setError(true); });
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; trail.current = []; instance?.remove(); map.current = null; marker.current = null; homeMarker.current = null; };
  }, [loadSdk, loadStyle, attempt, walk]);
  useEffect(() => {
    if (!walk || !error || ready || attempt >= 3) return;
    const timer = globalThis.setTimeout(() => {
      setError(false);
      setAttempt(value => value + 1);
    }, 2000 * 2 ** attempt);
    return () => globalThis.clearTimeout(timer);
  }, [walk, error, ready, attempt]);
  const longitude = coordinates?.[0], latitude = coordinates?.[1];
  const homeLongitude = homeCoordinates?.[0], homeLatitude = homeCoordinates?.[1];
  useEffect(() => {
    if (!marker.current || !map.current) return;
    marker.current.setDraggable(Boolean(onSelect) && !disabled);
    if (homeMarker.current) {
      if (valid([homeLongitude, homeLatitude])) homeMarker.current.setLngLat([homeLongitude, homeLatitude]).addTo(map.current);
      else homeMarker.current.remove();
    }
    if (valid([longitude, latitude])) {
      if (walk && ready) return moveWalker(map.current, marker.current, trail.current, [longitude, latitude]);
      marker.current.setLngLat([longitude, latitude]).addTo(map.current);
      map.current.easeTo({ center: [longitude, latitude], zoom: Math.max(map.current.getZoom?.() ?? 11, 15), duration: 300 });
    } else {
      marker.current.remove();
      if (valid([homeLongitude, homeLatitude])) {
        map.current.easeTo({ center: [homeLongitude, homeLatitude], zoom: Math.max(map.current.getZoom?.() ?? 11, 15), duration: 300 });
      }
    }
  }, [longitude, latitude, homeLongitude, homeLatitude, disabled, onSelect, ready, walk]);
  return <div className="pwc-vietmap" data-failed={error && !ready ? true : undefined}>
    <div ref={container} className="pwc-vietmap__canvas" role="region" aria-label={label} />
    {overlayMessage && (
      <p className="pwc-vietmap__overlay" role="status" data-message-code={overlayMessageCode}>
        {overlayMessage}
      </p>
    )}
    {error && walk && !ready && attempt < 3 ? <p role="status">Đang kết nối lại bản đồ…</p> : error ? <div className="pwc-vietmap__status"><p role="status">Chưa tải được bản đồ Vietmap.</p><Button variant="secondary" onClick={() => { setError(false); setReady(false); setAttempt(value => value + 1); }}>Thử tải bản đồ</Button></div> : !ready && <p role="status">Đang tải bản đồ…</p>}
  </div>;
}
