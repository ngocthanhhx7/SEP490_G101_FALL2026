import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VisitTravel } from '../../src/components/common/VisitTravel.jsx';
import { locateDevice } from '../../src/utils/device-location.js';
import { moveWalker } from '../../src/components/common/walk-marker.js';

jest.mock('../../src/utils/device-location.js', () => ({ locateDevice: jest.fn() }));
jest.mock('../../src/components/common/VietmapView.jsx', () => ({
  VietmapView: ({ coordinates }) => <div data-testid="map">{coordinates?.join(',')}</div>
}));
const point = { coordinates: [105, 21], accuracyMeters: 7 };
const idle = { available: true, sharing: false, version: 0 };
const live = () => ({ ...idle, sharing: true, fresh: true, version: 1,
  location: { ...point, observedAt: new Date().toISOString() } });
const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
function visibility(value) {
  Object.defineProperty(document, 'hidden', { configurable: true, value });
  document.dispatchEvent(new globalThis.Event('visibilitychange'));
}
beforeEach(() => {
  jest.useFakeTimers();
  visibility(false);
  locateDevice.mockImplementation(async () => ({ ...point, observedAt: new Date().toISOString() }));
});
afterEach(() => {
  cleanup();
  jest.resetAllMocks();
  jest.useRealTimers();
  if (hidden) Object.defineProperty(document, 'hidden', hidden);
  else delete document.hidden;
});

test('customer automatically recovers on reconnect and immediately clears revoked GPS', async () => {
  const api = { travel: jest.fn().mockResolvedValueOnce({ data: live() })
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: live() })
    .mockRejectedValueOnce({ code: 'FORBIDDEN' }) };
  await act(async () => render(<VisitTravel dogWalk available api={api} visitId="one" />));
  expect(screen.getByTestId('map')).toHaveTextContent('105,21');
  expect(screen.queryByRole('button')).toBeNull();
  await act(async () => jest.advanceTimersByTime(3000));
  expect(screen.getByRole('alert')).toHaveTextContent('Đang tự thử lại');
  await act(async () => { globalThis.dispatchEvent(new globalThis.Event('online')); });
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => jest.advanceTimersByTime(3000));
  expect(screen.queryByTestId('map')).toBeNull();
});

test('explicit sharing, hidden pause, resume and stop ignore a delayed position response', async () => {
  let finish;
  const api = { travel: jest.fn(async () => ({ data: idle })),
    travelCommand: jest.fn(async (_, body) => ({ data: body.action === 'START' ? { ...live(), sessionId: 'one' } : idle })),
    travelLocation: jest.fn().mockResolvedValueOnce({ data: live() })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })) };
  await act(async () => render(<VisitTravel dogWalk available employee api={api} visitId="one" />));
  expect(locateDevice).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByText('Chia sẻ vị trí')); });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByTestId('map')).toHaveTextContent('105,21');
  locateDevice.mockResolvedValueOnce({ ...point, observedAt: new Date().toISOString() });
  await act(async () => jest.advanceTimersByTime(5000));
  expect(api.travelLocation).toHaveBeenCalledTimes(1);
  await act(async () => { visibility(true); jest.advanceTimersByTime(10000); });
  expect(api.travelLocation).toHaveBeenCalledTimes(1);
  await act(async () => visibility(false));
  expect(api.travelLocation).toHaveBeenCalledTimes(2);
  await act(async () => { fireEvent.click(screen.getByText('Dừng chia sẻ')); });
  await act(async () => finish({ data: live() }));
  expect(screen.getByTestId('map')).toBeEmptyDOMElement();
  expect(screen.getByText('Chia sẻ vị trí')).toBeVisible();
});

test('trail ignores jitter, breaks on jumps and respects reduced motion', () => {
  const map = { getSource: () => ({ setData: jest.fn() }), easeTo: jest.fn() };
  const marker = { getElement: () => document.createElement('div'), setLngLat: jest.fn() };
  const trail = [];
  const media = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  try {
    for (const x of [105, 105.000001, 105.0001]) moveWalker(map, marker, trail, [x, 21]);
    expect(trail).toHaveLength(2);
    expect(map.easeTo).toHaveBeenLastCalledWith({ center: [105.0001, 21], duration: 0 });
    moveWalker(map, marker, trail, [106, 21]);
    expect(trail).toEqual([[106, 21]]);
  } finally { globalThis.matchMedia = media; }
});
