import { beforeAll } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../src/routes/AppRoutes.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';

const bookingId = '6af6837addad30d9548707bb';
const visitId = '6af6837addad30d9548707d8';
const path = '/account/bookings/' + bookingId + '/visits/' + visitId;
const tracker = '/api/v1/bookings/' + bookingId + '/visits/' + visitId + '/tracker';
const time = clock => '2026-11-04T' + clock + ':00+07:00';
const phases = [
  { key: 'ASSIGNED', at: '2026-11-03T20:15:00+07:00', reached: true },
  { key: 'IN_PROGRESS', at: time('06:58'), reached: true },
  { key: 'FINISHED', at: null, reached: false },
  { key: 'REPORT_READY', at: null, reached: false }
];
function legacyMilestones([assigned, inProgress, finished, reportReady], checklistAt) {
  return [assigned, { ...inProgress, key: 'ARRIVED' },
    { key: 'IN_PROGRESS', at: checklistAt, reached: Boolean(checklistAt) }, finished, reportReady];
}

const active = { asOf: time('07:12'),
  booking: { id: bookingId, code: 'BK-0042', visitNumber: 3, visitCount: 10 },
  visit: { id: visitId, status: 'IN_PROGRESS', showProgress: true, startAt: time('07:00'), endAt: time('07:30'),
    serviceName: 'Dắt chó đi dạo', durationMinutes: 30, address: '12 Nguyễn Trãi',
    pets: [{ name: 'Milo', breed: 'Corgi' }, { name: 'Bơ', breed: 'Poodle' }] },
  progress: phases, milestones: legacyMilestones(phases, time('07:03')), updates: [
    { key: 'IN_PROGRESS', at: time('07:03') },
    { key: 'ARRIVED', at: time('06:58') },
    { key: 'ASSIGNED', at: phases[0].at }
  ],
  sitter: { name: 'Lê Văn Minh', rating: 4.8 },
  actions: { profile: false, walkLocation: { eligible: true, available: false }, incident: false, careReport: false }
};
const completedPhases = phases.map((phase, index) => index < 2 ? phase : { ...phase, at: time('07:30'), reached: true });
const done = { ...active, asOf: time('07:31'), visit: { ...active.visit, status: 'REPORT_READY' },
  progress: completedPhases, milestones: legacyMilestones(completedPhases, time('07:03')),
  actions: { ...active.actions, careReport: true }
};
const originalFetch = globalThis.fetch;
const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
const adapter = { resolve: async () => ({ status: 'authenticated', user: { id: 'customer', roles: ['CUSTOMER'] } }) };
const envelope = data => ({ ok: true, status: 200, json: async () => ({ meta: { schemaVersion: 1 }, data }) });
beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
  else delete document.hidden;
  jest.useRealTimers();
});
function show(getTracker, getPhoto, getWalk) {
  globalThis.fetch = jest.fn(async url => {
    if (url === tracker && getTracker) return envelope(await getTracker());
    if (getWalk && url === '/api/v1/employee-scheduling/visits/' + visitId + '/dog-walk') return envelope(await getWalk());
    if (url.startsWith('/api/v1/private-images/') && getPhoto) return getPhoto(url);
    if (url === '/api/v1/checkout/bookings/' + bookingId)
      return envelope({ id: bookingId, state: 'IN_PROGRESS', paymentMode: 'POSTPAY', paymentState: 'UNPAID',
        visits: [], careShifts: [], scheduleProposals: [], details: { terms: [], price: { visitPricesVnd: [] },
          visits: [{ ...active.visit, state: 'COMPLETED', sitterName: 'Lê Văn Minh',
            checklist: [{ itemId: 'one', label: 'Dắt Milo đi dạo', status: 'DONE' }] }] } });
    return { ok: false, status: 404, json: async () => ({ error: { code: 'RESOURCE_NOT_FOUND' } }) };
  });
  render(<MemoryRouter initialEntries={[path]}><SessionProvider adapter={adapter}><AppRoutes /></SessionProvider></MemoryRouter>);
}
const reads = () => globalThis.fetch.mock.calls.filter(([url]) => url === tracker).length;

test('the customer can expand the assigned sitter published introduction inside the visit', async () => {
  show(() => ({ ...active, sitter: { ...active.sitter, profile: { bio: 'Giới thiệu đã duyệt', areas: ['Hà Nội'],
    experience: 'Có kinh nghiệm chăm sóc chó', recentRatings: [{ rating: 4, createdAt: time('07:00'), comment: 'Chăm sóc rất chu đáo' }] } },
    actions: { ...active.actions, profile: true } }));
  const toggle = await screen.findByText('Xem hồ sơ người chăm sóc');
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await screen.findByText('Giới thiệu đã duyệt')).toBeVisible();
  expect(screen.getByText('Hà Nội')).toBeVisible();
  const ratings = screen.getByRole('region', { name: 'Đánh giá gần đây' });
  expect(within(ratings).getByText('Chăm sóc rất chu đáo')).toBeVisible();
  expect(within(ratings).getByLabelText('4 sao')).toBeVisible();
});

test('opening the profile on a completed visit rechecks publication', async () => {
  let published = true;
  show(() => ({ ...active, visit: { ...active.visit, status: 'REPORT_READY' },
    sitter: { ...active.sitter, ...(published && { profile: { bio: 'Giới thiệu cũ' } }) },
    actions: { ...active.actions, profile: published } }));
  const toggle = await screen.findByRole('button', { name: 'Xem hồ sơ người chăm sóc' });
  published = false;
  fireEvent.click(toggle);
  expect(await screen.findByText('Hồ sơ hiện không được công bố.')).toBeVisible();
  expect(screen.queryByText('Giới thiệu cũ')).not.toBeInTheDocument();
});

test('exposes the journey only when the owner tracker returns the travel capability', async () => {
  show(() => ({ ...active, actions: { ...active.actions, travel: true } }));
  expect(await screen.findByText('Hành trình đến điểm chăm sóc')).toBeVisible();
});

const walkMap = { name: 'Vị trí hiện tại của người chăm sóc khi đi dạo' };
const tracking = { ...active, actions: { ...active.actions, walkLocation: { eligible: true, available: true }, incident: true } };
const freshWalk = () => ({ available: true, state: 'EN_ROUTE', sharing: true, fresh: true,
  homeCoordinates: [105.84, 21.01],
  location: { coordinates: [105.85, 21.02], observedAt: new Date().toISOString(), accuracyMeters: 10 } });

test('IT-FE14-UC46-01 Customer sees the live map after check-in', async () => {
  const getWalk = jest.fn(freshWalk);
  show(() => tracking, undefined, getWalk);
  expect(await screen.findByRole('region', walkMap)).toBeVisible();
  expect(getWalk).toHaveBeenCalled();
  expect(document.querySelector('[data-message-code="MSG146"]')).toBeNull();
});

test('IT-FE14-UC46-03 a home visit neither renders a map nor requests walk coordinates', async () => {
  const getWalk = jest.fn(freshWalk);
  show(() => ({ ...active, visit: { ...active.visit, serviceName: 'Chăm sóc tại nhà' },
    actions: { ...active.actions, walkLocation: { eligible: false, available: false } } }), undefined, getWalk);
  expect(await screen.findByRole('region', { name: 'Tiến trình buổi' })).toBeVisible();
  expect(screen.queryByText('Theo dõi đi dạo')).toBeNull();
  expect(screen.queryByRole('region', walkMap)).toBeNull();
  expect(getWalk).not.toHaveBeenCalled();
});

test('IT-FE14-UC46-06 the tracked Visit opens its own incident form', async () => {
  show(() => tracking, undefined, freshWalk);
  expect(await screen.findByRole('region', walkMap)).toBeVisible();
  const links = screen.getAllByRole('link', { name: /Báo(?: cáo)? sự cố/ });
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAccessibleName('Báo sự cố');
  expect(links[0]).toHaveAttribute('href', '/visits/' + visitId + '/incidents/new');
  fireEvent.click(links[0]);
  expect(await screen.findByRole('heading', { name: 'Báo cáo sự cố' })).toBeVisible();
});

test('IT-FE14-UC46-05 stale location shows MSG146 and the map closes after checkout', async () => {
  jest.useFakeTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  let walk = freshWalk();
  let status = tracking;
  show(() => status, undefined, () => walk);
  expect(await screen.findByRole('region', walkMap)).toBeVisible();
  walk = { ...walk, fresh: false, location: null };
  await act(async () => { jest.advanceTimersByTime(30000); });
  const staleNotice = screen.getByText('Đang chờ vị trí mới từ điện thoại của người chăm sóc.');
  expect(staleNotice).toHaveAttribute('data-message-code', 'MSG146');
  expect(staleNotice.closest('.pwc-vietmap')).not.toBeNull();
  expect(screen.getByRole('region', walkMap)).toBeVisible();

  status = { ...done, actions: { ...done.actions, incident: true } };
  await act(async () => { jest.advanceTimersByTime(30000); });
  expect(screen.queryByRole('region', walkMap)).toBeNull();
  expect(screen.getAllByRole('link', { name: /Báo(?: cáo)? sự cố/ })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Xem báo cáo chăm sóc' })).toBeVisible();
});

test('ST-CAS-01 opens the incident form from an eligible visit with no walk map', async () => {
  show(() => ({ ...active, actions: { ...active.actions, walkLocation: { eligible: false, available: false }, incident: true } }));
  const link = await screen.findByRole('link', { name: 'Báo sự cố' });
  expect(link).toHaveAttribute('href', '/visits/' + visitId + '/incidents/new');
  fireEvent.click(link);
  expect(await screen.findByRole('heading', { name: 'Báo cáo sự cố' })).toBeVisible();
});

test('UC-78 renders four progress steps from the new response and returns to the booking', async () => {
  show(() => active);
  expect(await screen.findByRole('heading', { name: 'Theo dõi buổi chăm sóc' })).toBeVisible();
  expect(screen.queryByText('Hành trình đến điểm chăm sóc')).not.toBeInTheDocument();
  const progress = screen.getByRole('region', { name: 'Tiến trình buổi' });
  const steps = within(progress).getAllByRole('listitem');
  expect(steps).toHaveLength(4);
  expect(steps[1]).toHaveAttribute('aria-current', 'step');
  expect(steps[1]).toHaveTextContent('Đang làm');
  expect(steps[1]).toHaveTextContent('06:58');
  expect(within(progress).queryByText('Đã đến')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Theo dõi buổi chăm sóc' }).parentElement).toHaveTextContent('Đang làm');
  const updates = within(screen.getByRole('region', { name: 'Cập nhật trong buổi' })).getAllByRole('listitem');
  expect(updates[0]).toHaveTextContent('07:03');
  expect(updates[1]).toHaveTextContent('đã đến và check-in');
  expect(updates[2]).toHaveTextContent('20:15');
  expect(screen.getByText('Milo (Corgi), Bơ (Poodle)')).toBeVisible();
  expect(screen.queryByText(/Xem hồ sơ người chăm sóc|Xem vị trí đi dạo|Báo sự cố/)).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Quay lại Lịch đặt BK-0042' }));
  expect(await screen.findByRole('heading', { name: 'Chi tiết đơn chăm sóc' })).toBeVisible();
});

test.each([['ARRIVED', null], ['IN_PROGRESS', time('07:03')]])(
  'UC-78 renders four steps at check-in from a legacy %s response', async (status, checklistAt) => {
    const legacy = { ...active, visit: { ...active.visit, status }, milestones: legacyMilestones(phases, checklistAt),
      updates: checklistAt ? active.updates : active.updates.slice(1) };
    delete legacy.progress;
    show(() => legacy);
    const panel = await screen.findByRole('region', { name: 'Tiến trình buổi' });
    const steps = within(panel).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(steps[1]).toHaveTextContent('Đang làm');
    expect(steps[1]).toHaveTextContent('06:58');
    expect(within(panel).queryByText('Đã đến')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Theo dõi buổi chăm sóc' }).parentElement).toHaveTextContent('Đang làm');
  }
);

test.each([
  ['ASSIGNED', 'Đã nhận', [phases[0], ...phases.slice(1).map(phase => ({ ...phase, reached: false, at: null }))]],
  ['FINISHED', 'Đã xong', [...completedPhases.slice(0, 3), phases[3]]],
  ['REPORT_READY', 'Có báo cáo', completedPhases]
])('UC-78 highlights the %s step and uses the same status beside the heading', async (status, label, stepsForStatus) => {
  const checklistAt = status === 'ASSIGNED' ? null : time('07:03');
  show(() => ({ ...active, visit: { ...active.visit, status },
    progress: stepsForStatus, milestones: legacyMilestones(stepsForStatus, checklistAt) }));
  const progress = await screen.findByRole('region', { name: 'Tiến trình buổi' });
  const steps = within(progress).getAllByRole('listitem');
  expect(steps).toHaveLength(4);
  expect(steps.find(step => step.getAttribute('aria-current') === 'step')).toHaveTextContent(label);
  expect(screen.getByRole('heading', { name: 'Theo dõi buổi chăm sóc' }).parentElement).toHaveTextContent(label);
  if (status === 'FINISHED') {
    expect(screen.getByRole('heading', { name: 'Đã xong · Đang hoàn tất báo cáo' })).toBeVisible();
  }
  if (status === 'REPORT_READY') {
    expect(screen.getByRole('heading', { name: 'Đã xong · Báo cáo đã sẵn sàng' })).toBeVisible();
    expect(steps[2]).toHaveTextContent('07:30');
    expect(steps[3]).toHaveTextContent('07:30');
  }
});

test('UC-78 has no Báo sự cố action when the tracker denies a foreign visit with 404', async () => {
  show(null);
  await screen.findByRole('alert');
  expect(globalThis.fetch).toHaveBeenCalledWith(tracker, expect.any(Object));
  expect(screen.queryByRole('link', { name: 'Báo sự cố' })).toBeNull();
});

test('shows the task, pet and private photo after a poll before checkout', async () => {
  jest.useFakeTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const photo = 'a'.repeat(64);
  let current = { ...active, careUpdates: [] };
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:synthetic');
  URL.revokeObjectURL = jest.fn();
  const getPhoto = jest.fn(async () => ({ ok: true, status: 200,
    headers: new Headers({ 'Content-Type': 'image/png', 'Content-Length': '3' }),
    blob: async () => new globalThis.Blob(['png'], { type: 'image/png' }) }));
  try {
    show(() => current, getPhoto);
    await screen.findByText('Chưa có nhiệm vụ hoặc ảnh được chia sẻ trong buổi này.');
    current = { ...active, careUpdates: [{ taskKey: 'feeding:milo', petName: 'Milo', title: 'Cho ăn',
      status: 'COMPLETED', at: time('07:13'), photos: [{ mediaId: photo, label: 'Bát thức ăn' }] }] };
    await act(async () => { jest.advanceTimersByTime(30000); });
    const duringCare = screen.getByRole('region', { name: 'Nhiệm vụ và ảnh trong buổi' });
    expect(within(duringCare).getByRole('heading', { name: 'Cho ăn · Milo' })).toBeVisible();
    expect(await within(duringCare).findByRole('button', { name: 'Xem trước Bát thức ăn' })).toBeVisible();
    expect(getPhoto).toHaveBeenCalledWith('/api/v1/private-images/' + photo + '/content');
    expect(screen.queryByRole('button', { name: 'Xem báo cáo chăm sóc' })).toBeNull();
  } finally {
    cleanup();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  }
});

test('UC-78 shows finding a sitter in place of the steps', async () => {
  show(() => ({ ...active, sitter: null, visit: { ...active.visit, status: 'FINDING_SITTER', showProgress: false },
    updates: [] }));
  expect((await screen.findAllByText('Đang tìm người')).length).toBeGreaterThan(0);
  expect(screen.queryByText('Đã nhận')).toBeNull();
});

test('UC-78 checks again when visible and stops after the report is ready', async () => {
  jest.useFakeTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  let current = active;
  show(() => current);
  await screen.findByRole('heading', { name: 'Theo dõi buổi chăm sóc' });
  expect(reads()).toBe(1);
  await act(async () => { jest.advanceTimersByTime(30000); });
  expect(reads()).toBe(2);
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  fireEvent(document, new window.Event('visibilitychange'));
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(reads()).toBe(2);
  current = done;
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  fireEvent(document, new window.Event('visibilitychange'));
  expect(await screen.findByRole('button', { name: 'Xem báo cáo chăm sóc' })).toBeVisible();
  expect(reads()).toBe(3);
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(reads()).toBe(3);
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo cáo chăm sóc' }));
  expect(await screen.findByText('Dắt Milo đi dạo')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Báo cáo buổi chăm sóc' })).toBeVisible());
});

test.each([
  ['ASSIGNED', true],
  ['ASSIGNED', false],
  ['IN_PROGRESS', false]
])('UC-33 displays the server late notice for tracker status %s and late=%s', async (status, late) => {
  const steps = status === 'ASSIGNED' ? [phases[0], ...phases.slice(1).map(step => ({ ...step, reached: false, at: null }))] : phases;
  show(() => ({ ...active, visit: { ...active.visit, status, late }, progress: steps, milestones: legacyMilestones(steps, null) }));
  expect(await screen.findByRole('heading', { name: 'Theo dõi buổi chăm sóc' })).toBeVisible();
  const notice = screen.queryByText('Người chăm sóc chưa check-in và buổi đã quá giờ hẹn.');
  if (late) expect(notice).toBeVisible();
  else expect(notice).not.toBeInTheDocument();
});

test('UC-78 separates careSummary completed/skipped counts, refresh vs activity time, 3 tabs, and distinct CLOSED copy', async () => {
  const checkInPhoto = 'c'.repeat(64);
  const taskPhoto = 'd'.repeat(64);
  const getPhoto = jest.fn(async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'Content-Type': 'image/png', 'Content-Length': '3' }),
    blob: async () => new globalThis.Blob(['png'], { type: 'image/png' })
  }));
  const enriched = {
    ...active,
    asOf: time('07:29'),
    evidence: [{ kind: 'CHECK_IN', mediaId: checkInPhoto }],
    customerNote: 'Bơ ăn ngoan, đã uống nước.',
    careSummary: {
      title: 'Cắt móng',
      revision: 4,
      totalVisibleTasks: 3,
      completedCount: 1,
      skippedCount: 1,
      inProgressCount: 0,
      handledCount: 2,
      latestActivityAt: time('07:22'),
      tasks: [
        {
          taskKey: 'check:bo',
          phase: 'CHECK_IN',
          title: 'Tiếp nhận',
          petName: 'Bơ',
          status: 'COMPLETED',
          at: time('07:05'),
          note: 'Đã kiểm tra bàn chân',
          skipReason: null,
          fields: [{ label: 'Thái độ', value: 'Hợp tác' }],
          photos: [{ mediaId: taskPhoto, label: 'Ảnh chân bé' }]
        },
        {
          taskKey: 'brush:bo',
          phase: 'EXECUTION',
          title: 'Chải lông',
          petName: 'Bơ',
          status: 'SKIPPED',
          at: time('07:22'),
          note: null,
          skipReason: 'Chủ nuôi dặn bỏ qua hôm nay',
          fields: [],
          photos: []
        },
        {
          taskKey: 'trim:bo',
          phase: 'EXECUTION',
          title: 'Cắt móng',
          petName: 'Bơ',
          status: 'PENDING',
          at: null,
          note: null,
          skipReason: null,
          fields: [],
          photos: []
        }
      ]
    }
  };
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:synthetic');
  URL.revokeObjectURL = jest.fn();
  try {
    show(() => enriched, getPhoto);

    // Hero separates activity time (07:22) from refresh time (07:29) and separates completed vs skipped
    expect(await screen.findByText(/2\/3 việc đã xử lý \(1 đã thực hiện · 1 bỏ qua có lý do\)/)).toBeVisible();
    expect(screen.getByText(/Cập nhật gần nhất:.*07:22/)).toBeVisible();
    expect(screen.getByText(/Đã cập nhật trang lúc 07:29/)).toBeVisible();

    // Only latest recorded task (Chải lông) is expanded by default; older task expands on click
    expect(screen.getByText(/Chủ nuôi dặn bỏ qua hôm nay/)).toBeVisible();
    expect(screen.queryByText('Đã kiểm tra bàn chân')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chi tiết' }));
    expect(screen.getByText('Đã kiểm tra bàn chân')).toBeVisible();
    expect(screen.getByText('Hợp tác')).toBeVisible();

    // Keyboard ArrowRight/ArrowLeft/End/Home transfers focus across all 3 tabs consecutively
    const progressTab = screen.getByRole('tab', { name: 'Tiến độ' });
    const photosTab = screen.getByRole('tab', { name: /Ảnh \(2\)/ });
    const infoTab = screen.getByRole('tab', { name: 'Thông tin' });
    progressTab.focus();
    fireEvent.keyDown(progressTab, { key: 'ArrowRight' });
    expect(photosTab).toHaveFocus();
    expect(photosTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: 'Xem trước Ảnh check-in' })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Xem trước Ảnh chân bé' })).toBeVisible();

    fireEvent.keyDown(photosTab, { key: 'ArrowRight' });
    expect(infoTab).toHaveFocus();
    expect(infoTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText('Bơ ăn ngoan, đã uống nước.').length).toBeGreaterThan(0);

    fireEvent.keyDown(infoTab, { key: 'Home' });
    expect(progressTab).toHaveFocus();
    expect(progressTab).toHaveAttribute('aria-selected', 'true');

    // Distinct CLOSED and CANCELLED states keep default Tiến độ panel non-empty
    cleanup();
    show(() => ({ ...active, visit: { ...active.visit, status: 'CLOSED', showProgress: false }, updates: [] }));
    expect(await screen.findByRole('heading', { name: 'Buổi chăm sóc đã được điều phối đóng' })).toBeVisible();

    cleanup();
    show(() => ({ ...active, visit: { ...active.visit, status: 'CANCELLED', showProgress: false }, updates: [] }));
    expect(await screen.findByRole('heading', { name: 'Buổi chăm sóc đã huỷ' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Tiến trình buổi' })).toBeVisible();
  } finally {
    cleanup();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  }
});

test('ST3-11 clicking Xem hồ sơ người chăm sóc inside Care Report opens Visit Status Tracker with sitter profile expanded', async () => {
  const sitterTracker = {
    ...done,
    sitter: {
      name: 'Lê Văn Minh',
      rating: 4.8,
      reviewCount: 15,
      completedVisitsCount: 12,
      hasAvatar: true,
      profile: {
        bio: 'Giới thiệu đã duyệt của người chăm sóc',
        areas: ['Cầu Giấy'],
        experience: '5 năm chăm sóc chó mèo',
        recentRatings: [{ rating: 5, createdAt: time('07:00'), comment: 'Rất chu đáo' }]
      }
    },
    actions: { ...done.actions, profile: true }
  };

  globalThis.fetch = jest.fn(async url => {
    if (url === tracker) return envelope(sitterTracker);
    if (url === '/api/v1/checkout/bookings/' + bookingId) {
      return envelope({
        id: bookingId,
        bookingCode: 'BK-0042',
        state: 'COMPLETED',
        paymentMode: 'PREPAY',
        paymentState: 'PAID',
        visits: [],
        careShifts: [],
        scheduleProposals: [],
        details: {
          terms: [],
          price: { visitPricesVnd: [100000], totalVnd: 100000 },
          visits: [{
            id: visitId,
            startAt: time('07:00'),
            endAt: time('07:30'),
            checkInAt: time('07:00'),
            checkOutAt: time('07:30'),
            state: 'COMPLETED',
            reportReady: true,
            serviceName: 'Dắt chó đi dạo',
            pets: [{ name: 'Milo' }],
            sitterName: 'Lê Văn Minh',
            checklist: [{ itemId: 'one', label: 'Dắt Milo đi dạo', status: 'DONE' }],
            customerNote: 'Milo rất ngoan.'
          }]
        }
      });
    }
    if (url.startsWith('/api/v1/complaints/eligibility/bookings/' + bookingId)) {
      return envelope({
        booking: { id: bookingId, code: 'BK-0042', version: 1 },
        wholeBooking: { eligible: false },
        visits: [{ id: visitId, state: 'COMPLETED', canSubmit: false, eligibility: { eligible: false } }]
      });
    }
    if (url.startsWith('/api/v1/booking-changes/bookings/' + bookingId)) {
      return envelope({ bookingId, visits: [], serverNow: time('07:31') });
    }
    if (url.startsWith('/api/v1/notifications')) {
      return envelope({ items: [], unreadCount: 0, nextCursor: null });
    }
    return { ok: false, status: 404, json: async () => ({ error: { code: 'RESOURCE_NOT_FOUND' } }) };
  });

  render(
    <MemoryRouter initialEntries={['/account/bookings/' + bookingId]}>
      <SessionProvider adapter={adapter}>
        <AppRoutes />
      </SessionProvider>
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Xem' }));
  const reportDialog = await screen.findByRole('dialog', { name: 'Báo cáo buổi chăm sóc' });
  const profileLink = within(reportDialog).getByRole('link', { name: 'Xem hồ sơ người chăm sóc' });
  expect(profileLink).toHaveAttribute('href', path);
  fireEvent.click(profileLink);

  expect(await screen.findByRole('heading', { name: 'Theo dõi buổi chăm sóc' })).toBeVisible();
  const toggle = await screen.findByRole('button', { name: 'Thu gọn hồ sơ người chăm sóc' });
  expect(toggle).toHaveAttribute('aria-expanded', 'true');

  const avatar = screen.getByRole('img', { name: 'Ảnh đại diện Lê Văn Minh' });
  expect(avatar).toHaveAttribute('src', `/api/v1/bookings/${bookingId}/visits/${visitId}/sitter-avatar`);
  expect(await screen.findByText('Giới thiệu đã duyệt của người chăm sóc')).toBeVisible();
  expect(screen.getByText(/5 năm chăm sóc chó mèo/)).toBeVisible();
  expect(screen.getAllByText(/12 buổi đã làm/).length).toBeGreaterThan(0);
  expect(screen.getByText(/★ 4,8 trên 5/)).toBeVisible();
  expect(screen.getByText(/15 đánh giá/)).toBeVisible();
});

test('IT-N46: appends avatarVersion query to sitter-avatar URL and retries image when version changes', async () => {
  const v1 = {
    ...done,
    visit: { ...done.visit, status: 'IN_PROGRESS' },
    sitter: { name: 'Lê Văn Minh', rating: 4.8, reviewCount: 15, completedVisitsCount: 12, hasAvatar: true, avatarVersion: 1 }
  };
  const v2 = {
    ...v1,
    sitter: { ...v1.sitter, avatarVersion: 2 }
  };
  let call = 0;
  globalThis.fetch = jest.fn(async url => {
    if (url === tracker) {
      call += 1;
      return envelope(call === 1 ? v1 : v2);
    }
    return { ok: false, status: 404, json: async () => ({ error: { code: 'RESOURCE_NOT_FOUND' } }) };
  });

  render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider adapter={adapter}>
        <AppRoutes />
      </SessionProvider>
    </MemoryRouter>
  );

  const img1 = await screen.findByRole('img', { name: 'Ảnh đại diện Lê Văn Minh' });
  expect(img1).toHaveAttribute('src', `/api/v1/bookings/${bookingId}/visits/${visitId}/sitter-avatar?v=1`);

  fireEvent.error(img1);
  expect(screen.queryByRole('img', { name: 'Ảnh đại diện Lê Văn Minh' }).tagName).toBe('SPAN');

  fireEvent(document, new window.Event('visibilitychange'));
  await waitFor(() => {
    const img2 = screen.getByRole('img', { name: 'Ảnh đại diện Lê Văn Minh' });
    expect(img2.tagName).toBe('IMG');
    expect(img2).toHaveAttribute('src', `/api/v1/bookings/${bookingId}/visits/${visitId}/sitter-avatar?v=2`);
  });
});
