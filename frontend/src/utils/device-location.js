// A one-shot, user-initiated position read; does not start tracking or persist data.
export function locateDevice() {
  return new Promise((resolve, reject) => {
    if (!globalThis.navigator?.geolocation) {
      reject(new Error('GPS unavailable'));
      return;
    }
    globalThis.navigator.geolocation.getCurrentPosition(position => resolve({
      coordinates: [position.coords.longitude, position.coords.latitude],
      accuracyMeters: position.coords.accuracy,
      observedAt: new Date(position.timestamp).toISOString()
    }), reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  });
}
