import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { VisitExecution } from '../../src/pages/sitter/VisitExecution.jsx';
import { prepareVisitPhoto, VISIT_PHOTO_MAX_PIXELS } from '../../src/services/visit-photo.js';

const original = {
  getContext: window.HTMLCanvasElement.prototype.getContext,
  toBlob: window.HTMLCanvasElement.prototype.toBlob
};
let drawn;

beforeEach(() => {
  drawn = [];
  globalThis.URL.createObjectURL = jest.fn(() => 'blob:synthetic-care');
  globalThis.URL.revokeObjectURL = jest.fn();
  window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect: () => {}, drawImage: () => {} });
  window.HTMLCanvasElement.prototype.toBlob = function toBlob(resolve, type) {
    drawn.push({ width: this.width, height: this.height });
    resolve(new globalThis.Blob(['shrunk'], { type }));
  };
});
afterEach(() => {
  cleanup();
  delete globalThis.createImageBitmap;
  Object.assign(window.HTMLCanvasElement.prototype, original);
});

const photo = (name = 'IMG_0001.jpg', bytes = 6) => new globalThis.File(['x'.repeat(bytes)], name, { type: 'image/jpeg' });
const decodesAs = (width, height) => {
  globalThis.createImageBitmap = jest.fn().mockResolvedValue({ width, height, close: jest.fn() });
};

test.each([[4032, 3024], [3024, 4032], [8064, 6048], [2400, 2400]])(
  'a %i x %i camera photo is redrawn within the server pixel limit',
  async (width, height) => {
    decodesAs(width, height);
    const result = await prepareVisitPhoto(photo());
    expect(result).toMatchObject({ name: 'IMG_0001.jpg', type: 'image/jpeg' });
    expect(drawn).toHaveLength(1);
    expect(drawn[0].width * drawn[0].height).toBeLessThanOrEqual(VISIT_PHOTO_MAX_PIXELS);
    expect(drawn[0].width / drawn[0].height).toBeCloseTo(width / height, 2);
  }
);

test('a photo within both limits is sent as taken', async () => {
  decodesAs(2000, 2000);
  const file = photo();
  expect(await prepareVisitPhoto(file)).toBe(file);
  expect(drawn).toHaveLength(0);
});

test('a photo the browser cannot decode is left to the server to check', async () => {
  globalThis.createImageBitmap = jest.fn().mockRejectedValue(new Error('decode'));
  const file = photo();
  expect(await prepareVisitPhoto(file)).toBe(file);
});

const visit = { visitId: 'visit', version: 2, state: 'ASSIGNED', checklistItemIds: ['service-scope'], checklist: [] };
const checkInApi = () => ({
  execution: jest.fn().mockResolvedValue({ data: visit }),
  uploadEvidence: jest.fn().mockResolvedValue({ id: 'a'.repeat(64), state: 'READY' }),
  executeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS' } })
});

test('Check in opens the camera and the photo taken saves the check-in', async () => {
  const api = checkInApi();
  render(<VisitExecution api={api} visitId="visit" />);
  const camera = await screen.findByLabelText('Chụp hoặc chọn ảnh');
  const open = jest.spyOn(camera, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: 'Check-in bắt đầu ca' }));
  expect(open).toHaveBeenCalledTimes(1);
  expect(api.uploadEvidence).not.toHaveBeenCalled();

  fireEvent.change(camera, { target: { files: [photo()] } });
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledTimes(1));
  expect(api.executeVisit.mock.calls[0].slice(0, 3)).toEqual(['visit', 'check-ins', { expectedVersion: 2, mediaId: 'a'.repeat(64) }]);
});

test('check-in waits for a large phone photo to be shrunk and uploads the smaller file', async () => {
  let finishDecoding;
  globalThis.createImageBitmap = jest.fn(() => new Promise(resolve => { finishDecoding = resolve; }));
  const api = checkInApi();
  render(<VisitExecution api={api} visitId="visit" />);
  const large = photo('IMG_0001.jpg', 6 * 1024 * 1024);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [large] } });
  expect(screen.getByText('Đang chuẩn bị ảnh…', { selector: 'p[role="status"]' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Check-in bắt đầu ca' })).toBeDisabled();

  expect(api.uploadEvidence).not.toHaveBeenCalled();
  await act(async () => finishDecoding({ width: 4032, height: 3024, close: () => {} }));
  await waitFor(() => expect(api.uploadEvidence).toHaveBeenCalledTimes(1));
  const [sent] = api.uploadEvidence.mock.calls[0];
  expect(sent).not.toBe(large);
  expect(sent.size).toBeLessThan(large.size);
});

test('a slow first photo cannot replace the photo chosen after it', async () => {
  const pending = [];
  globalThis.createImageBitmap = jest.fn(() => new Promise(resolve => { pending.push(resolve); }));
  const api = checkInApi();
  render(<VisitExecution api={api} visitId="visit" />);
  const input = await screen.findByLabelText('Chụp hoặc chọn ảnh');
  fireEvent.change(input, { target: { files: [photo('first.jpg')] } });
  fireEvent.change(input, { target: { files: [photo('second.jpg')] } });
  await act(async () => pending[1]({ width: 800, height: 600, close: () => {} }));
  await act(async () => pending[0]({ width: 800, height: 600, close: () => {} }));
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledTimes(1));
  expect(api.uploadEvidence).toHaveBeenCalledTimes(1);
  expect(api.uploadEvidence.mock.calls[0][0].name).toBe('second.jpg');
});
