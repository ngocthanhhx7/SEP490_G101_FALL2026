export function createWalker() {
  const element = document.createElement('div');
  element.className = 'walk-marker';
  element.setAttribute('aria-label', 'Người dắt chó');
  element.setAttribute('role', 'img');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 46 42');
  for (const d of ['M10 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0 M5 20L8 14 14 13 19 19 23 19M14 13L12 24',
    'M12 24L6 36M12 24L18 35', 'M23 19Q27 27 36 24M25 28L22 25M25 28H35L37 22 39 25 43 26 39 29H36L35 32H26Z M27 32L25 37M34 32L37 37']) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  element.append(svg);
  return element;
}

// No persistent history. Discard jumps and limit the visible trail to the latest 120 points.
export function moveWalker(map, marker, trail, point) {
  const previous = trail.at(-1);
  const [x, y] = point;
  const delta = previous && Math.hypot((x - previous[0]) * Math.cos(y * Math.PI / 180), y - previous[1]) * 111320;
  if (delta > 100) trail.length = 0;
  if (trail.length && delta < 3) return;
  trail.push(point);
  if (trail.length > 120) trail.shift();
  const from = trail.at(-2);
  const animate = from && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const element = marker.getElement();
  const start = globalThis.performance.now();
  let frame;
  function draw(time) {
    const t = animate ? Math.min(1, (time - start) / 1800) : 1;
    const position = t === 1 ? point : [from[0] + (x - from[0]) * t, from[1] + (y - from[1]) * t];
    marker.setLngLat(position);
    const data = { type: 'FeatureCollection', features: from ? [{ type: 'Feature', properties: {},
      geometry: { type: 'LineString', coordinates: [...trail.slice(0, -1), position] } }] : [] };
    const source = map.getSource('walk');
    if (source) source.setData(data);
    else {
      map.addSource('walk', { type: 'geojson', data });
      map.addLayer({ id: 'walk', type: 'line', source: 'walk', paint: { 'line-color': '#663496', 'line-width': 4 } });
    }
    element.classList.toggle('is-moving', t < 1);
    if (t < 1) frame = globalThis.requestAnimationFrame(draw);
  }
  draw(start);
  map.easeTo({ center: point, duration: animate ? 1800 : 0 });
  return () => {
    globalThis.cancelAnimationFrame(frame);
    element.classList.remove('is-moving');
  };
}
