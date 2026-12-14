import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VisitExecution } from '../../src/pages/sitter/VisitExecution.jsx';
import { DirectedBookingProposalPage } from '../../src/pages/customer/DirectedBookingProposalPage.jsx';
import { createEmployeeSchedulingApi } from '../../src/services/employee-scheduling-api.js';

beforeEach(() => {
  globalThis.URL.createObjectURL = jest.fn(() => 'blob:synthetic-care');
  globalThis.URL.revokeObjectURL = jest.fn();
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(cleanup);
test('lost check-in acknowledgement retries the same version and image without uploading again', async () => {
  const row = { visitId: 'visit', version: 2, state: 'ASSIGNED', checklistItemIds: ['service-scope'], checklist: [] };
  const api = { execution: jest.fn().mockResolvedValue({ data: row }), uploadEvidence: jest.fn().mockResolvedValue({ id: 'a'.repeat(64), state: 'READY' }),
    executeVisit: jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValue({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS' } }) };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['synthetic'], 'care.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Check-in bắt đầu ca' }));
  const retry = await screen.findByRole('button', { name: 'Kiểm tra lại thao tác ca' });
  expect(screen.getByLabelText('Chụp hoặc chọn ảnh')).toBeDisabled();
  fireEvent.click(retry);
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledTimes(2));
  expect(api.executeVisit.mock.calls[0]).toEqual(api.executeVisit.mock.calls[1]);
  expect(api.uploadEvidence).toHaveBeenCalledTimes(1);
});

test('missing checklist directs the sitter to coordination without offering an impossible save', async () => {
  const api = { execution: jest.fn().mockResolvedValue({
    data: { visitId: 'visit', version: 5, state: 'IN_PROGRESS', workflow: { mode: 'LEGACY' }, checklist: [] }
  }) };
  render(<VisitExecution api={api} visitId="visit" />);
  expect(await screen.findByText(/Hãy liên hệ nhân viên điều phối/)).toBeVisible();
  expect(screen.queryByText(/Buổi này dùng danh sách việc đã lưu/)).not.toBeInTheDocument();
  expect(screen.queryByText(/cần lưu việc khách dặn thêm/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Lưu nội dung chăm sóc' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Check-out hoàn tất ca' })).toBeDisabled();
  fireEvent.click(screen.getByRole('tab', { name: /Chăm sóc/ }));
  expect(screen.getByText(/Hãy liên hệ nhân viên điều phối/)).toBeVisible();
  expect(screen.queryByText(/lưu checklist rồi check-out/)).not.toBeInTheDocument();
});

test('care tab shows a saved checklist without asking the sitter to save again', async () => {
  const api = { execution: jest.fn().mockResolvedValue({
    data: { visitId: 'visit', version: 5, state: 'IN_PROGRESS', checklistItemIds: ['pet-condition'],
      checklist: [{ itemId: 'pet-condition', status: 'DONE' }] }
  }) };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.click(await screen.findByRole('tab', { name: /Chăm sóc/ }));
  expect(screen.getByText('Đã lưu nội dung chăm sóc.')).toBeVisible();
  expect(screen.queryByText(/lưu checklist rồi check-out/)).not.toBeInTheDocument();
});

test('checklist requires a reason for skipped work and sends only the current visit version', async () => {
  const api = { execution: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 5, state: 'IN_PROGRESS', checklistItemIds: ['pet-condition'], checklist: [] } }),
    executeVisit: jest.fn().mockResolvedValue({ data: {} }) };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Ghi nhận tình trạng thú cưng sau chăm sóc'), { target: { value: 'SKIPPED' } });
  expect(screen.getByRole('button', { name: 'Lưu nội dung chăm sóc' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Lý do không thực hiện: Ghi nhận tình trạng thú cưng sau chăm sóc'), { target: { value: 'Cần bác sĩ kiểm tra theo yêu cầu chủ nuôi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nội dung chăm sóc' }));
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledWith('visit', 'checklists', { expectedVersion: 5,
    items: [{ itemId: 'pet-condition', status: 'SKIPPED', reason: 'Cần bác sĩ kiểm tra theo yêu cầu chủ nuôi' }] }, expect.any(String)));
});

test('ST-BKG-43 shows MSG85 and keeps the saved checklist read-only while editing the checkout note', async () => {
  let row = { visitId: 'visit', version: 5, state: 'IN_PROGRESS', checklistSaved: false,
    checklistItemIds: ['service-scope', 'pet-condition'], checklist: [] };
  const api = {
    execution: jest.fn(async () => ({ data: row })),
    executeVisit: jest.fn(async (_visitId, action, payload) => {
      row = { ...row, version: row.version + 1,
        ...(payload.items ? { checklist: payload.items, checklistSaved: true } : { customerNote: payload.customerNote }),
        ...(action === 'check-outs' ? { state: 'COMPLETED', checkOutAt: '2026-11-28T03:00:00Z' } : {}) };
      return { data: row };
    }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'b'.repeat(64), state: 'READY' })
  };
  const renderVisit = key => <VisitExecution key={key} api={api} visitId="visit" />;
  const view = render(renderVisit('before-mutation'));
  const service = await screen.findByLabelText('Thực hiện nội dung dịch vụ');
  const save = () => screen.queryByRole('button', { name: 'Lưu nội dung chăm sóc' });
  const checkOut = () => screen.getByRole('button', { name: 'Check-out hoàn tất ca' });
  expect(save()).toBeDisabled();
  fireEvent.change(service, { target: { value: 'DONE' } });
  expect(save()).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Ghi nhận tình trạng thú cưng sau chăm sóc'), { target: { value: 'SKIPPED' } });
  expect(save()).toBeDisabled();
  const reason = 'Đã kiểm tra trước đó';
  const skipReason = () => screen.getByLabelText('Lý do không thực hiện: Ghi nhận tình trạng thú cưng sau chăm sóc');
  fireEvent.change(skipReason(), { target: { value: reason } });
  fireEvent.click(save());
  expect(await screen.findByText('Checklist đã được lưu.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Đang làm' })).toBeVisible();
  expect(screen.getByLabelText('Thực hiện nội dung dịch vụ')).toBeDisabled();
  expect(skipReason()).toBeDisabled();
  expect(skipReason()).toHaveValue(reason);
  expect(save()).not.toBeInTheDocument();
  expect(checkOut()).toBeDisabled();

  view.rerender(renderVisit('reopened'));
  expect(await screen.findByText('Đã lưu nội dung chăm sóc')).toBeVisible();
  expect(screen.getByLabelText('Thực hiện nội dung dịch vụ')).toBeDisabled();
  const note = await screen.findByLabelText('Ghi chú cho khách');
  expect(note).toBeEnabled();
  const addPhoto = () => fireEvent.change(screen.getByLabelText('Chụp hoặc chọn ảnh'), { target: {
    files: [new globalThis.File(['synthetic'], 'out.png', { type: 'image/png' })]
  } });
  addPhoto();
  expect(checkOut()).toBeDisabled();
  expect(screen.getByText('Trường này là bắt buộc.')).toBeVisible();
  expect(api.uploadEvidence).not.toHaveBeenCalled();
  fireEvent.change(note, { target: { value: 'Milo đã uống nước.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi chú' }));
  await waitFor(() => expect(screen.getByDisplayValue('Milo đã uống nước.')).toBeEnabled());
  expect(api.executeVisit).toHaveBeenNthCalledWith(2, 'visit', 'checklists', {
    expectedVersion: 6, customerNote: 'Milo đã uống nước.'
  }, expect.any(String));
  addPhoto();
  fireEvent.change(screen.getByLabelText('Ghi chú cho khách'), { target: { value: 'Milo uống nước và ăn đủ.' } });
  fireEvent.click(checkOut());
  await waitFor(() => expect(api.executeVisit).toHaveBeenNthCalledWith(3, 'visit', 'check-outs', {
    expectedVersion: 7, mediaId: 'b'.repeat(64), customerNote: 'Milo uống nước và ăn đủ.'
  }, expect.any(String)));
  expect(await screen.findByRole('heading', { name: 'Đã xong' })).toBeVisible();
});

test('ST-BKG-08 preserves an unsaved customer note across checklist save and saves it separately', async () => {
  let row = { visitId: 'visit', version: 5, state: 'IN_PROGRESS', checklistItemIds: ['pet-condition'],
    checklist: [], customerNote: 'Ghi chú đã lưu' };
  const api = { execution: jest.fn(async () => ({ data: row })), executeVisit: jest.fn(async (_id, _action, payload) => {
    row = { ...row, version: row.version + 1,
      ...(payload.items ? { checklist: payload.items, checklistSaved: true } : { customerNote: payload.customerNote }) };
    return { data: row };
  }) };
  render(<VisitExecution api={api} visitId="visit" />);
  const note = await screen.findByLabelText('Ghi chú cho khách');
  expect(note).toHaveValue('Ghi chú đã lưu');
  fireEvent.change(note, { target: { value: 'Milo uống đủ nước.' } });
  fireEvent.change(screen.getByLabelText('Ghi nhận tình trạng thú cưng sau chăm sóc'), { target: { value: 'DONE' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu nội dung chăm sóc' }));
  expect(await screen.findByText('Checklist đã được lưu.')).toBeVisible();
  expect(api.executeVisit).toHaveBeenNthCalledWith(1, 'visit', 'checklists', { expectedVersion: 5,
    items: [{ itemId: 'pet-condition', status: 'DONE' }] }, expect.any(String));
  expect(screen.getByLabelText('Ghi chú cho khách')).toHaveValue('Milo uống đủ nước.');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi chú' }));
  await waitFor(() => expect(api.executeVisit).toHaveBeenNthCalledWith(2, 'visit', 'checklists', {
    expectedVersion: 6, customerNote: 'Milo uống đủ nước.'
  }, expect.any(String)));
});

test('sitter saves a customer note independently of versioned workflow tasks', async () => {
  const api = {
    execution: jest.fn().mockResolvedValue({ data: {
      visitId: 'visit', version: 5, state: 'IN_PROGRESS', checklist: [],
      workflow: { mode: 'VERSIONED', title: 'Quy trình chăm sóc', tasks: [], completed: 0 },
      customerNote: 'Ghi chú đã lưu'
    } }),
    executeVisit: jest.fn().mockResolvedValue({ data: {} })
  };
  render(<VisitExecution api={api} visitId="visit" />);
  const note = await screen.findByLabelText('Ghi chú cho khách');
  expect(note).toHaveValue('Ghi chú đã lưu');
  fireEvent.change(note, { target: { value: 'Milo uống đủ nước.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi chú' }));
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledWith('visit', 'checklists',
    { expectedVersion: 5, customerNote: 'Milo uống đủ nước.' }, expect.any(String)));
});

test('the note field and save action are locked after the versioned execution window', async () => {
  const api = {
    execution: jest.fn().mockResolvedValue({ data: {
      visitId: 'visit', version: 5, state: 'IN_PROGRESS', checklist: [],
      workflow: { mode: 'VERSIONED', title: 'Quy trình chăm sóc', tasks: [], completed: 0 },
      serverNow: '2026-11-27T08:00:01Z', checkOutClosesAt: '2026-11-27T08:00:00Z',
      customerNote: 'Ghi chú đã lưu'
    } }),
    executeVisit: jest.fn()
  };
  render(<VisitExecution api={api} visitId="visit" />);
  expect(await screen.findByLabelText('Ghi chú cho khách')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Lưu ghi chú' })).toBeDisabled();
  expect(api.executeVisit).not.toHaveBeenCalled();
});

test('proposal route identity changes discard prior selection and confirmation operation', async () => {
  const proposal = id => ({ id, bookingId: 'booking', version: 0, state: 'PENDING_CUSTOMER_CONFIRMATION', slots: [{ startAt: '2026-11-20T02:00:00Z', endAt: '2026-11-20T03:00:00Z' }] });
  const api = { confirmProposal: jest.fn().mockRejectedValue({ code: 'TIMEOUT' }) };
  const { rerender } = render(<MemoryRouter><DirectedBookingProposalPage api={api} proposal={proposal('one')} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('radio'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' }));
  await screen.findByRole('button', { name: 'Kiểm tra lại xác nhận lịch' });
  rerender(<MemoryRouter><DirectedBookingProposalPage api={api} proposal={proposal('two')} /></MemoryRouter>);
  expect(await screen.findByRole('radio')).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' })).toBeDisabled();
});

test('transport does not report success for partial visit or proposal acknowledgements', async () => {
  const request = jest.fn().mockResolvedValue({ status: 200, data: {} });
  const api = createEmployeeSchedulingApi(request);
  await expect(api.executeVisit('visit', 'check-ins', { expectedVersion: 2, mediaId: 'a'.repeat(64) }, 'key')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(api.confirmProposal('proposal', { expectedVersion: 0, selectedSlot: {}, idempotencyKey: 'key' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('confirmed proposal preserves its loaded sitter name and summary', async () => {
  const proposal = { id: 'one', bookingId: 'booking', version: 0, state: 'PENDING_CUSTOMER_CONFIRMATION',
    sitter: { displayName: 'Sitter đã chọn' }, slots: [{ startAt: '2026-11-20T02:00:00Z', endAt: '2026-11-20T03:00:00Z' }] };
  const api = { confirmProposal: jest.fn().mockResolvedValue({ data: { proposal: { id: 'one', state: 'CONFIRMED' } } }) };
  render(<MemoryRouter><DirectedBookingProposalPage api={api} proposal={proposal} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('radio'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận lịch và gửi lời mời' }));
  await screen.findByRole('heading', { name: 'Đã gửi lời mời nhận ca' });
  expect(screen.getByText('Sitter đã chọn')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Xác nhận lịch và gửi lời mời' })).not.toBeInTheDocument();
});

test('leaving the visit during upload prevents a later care command', async () => {
  let finishUpload;
  const api = { execution: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 0, state: 'ASSIGNED', checklistItemIds: [], checklist: [] } }),
    uploadEvidence: jest.fn(() => new Promise(resolve => { finishUpload = resolve; })), executeVisit: jest.fn() };
  const { unmount } = render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['synthetic'], 'care.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Check-in bắt đầu ca' }));
  await waitFor(() => expect(api.uploadEvidence).toHaveBeenCalledTimes(1));
  unmount();
  finishUpload({ id: 'a'.repeat(64), state: 'READY' });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(api.executeVisit).not.toHaveBeenCalled();
});

test('check-out stays disabled until the checklist is saved on the server', async () => {
  const row = { visitId: 'visit', version: 2, state: 'IN_PROGRESS', checklistItemIds: ['pet-condition'], checklist: [] };
  const api = { execution: jest.fn().mockResolvedValue({ data: row }), uploadEvidence: jest.fn(), executeVisit: jest.fn() };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Ghi nhận tình trạng thú cưng sau chăm sóc'), { target: { value: 'DONE' } });
  fireEvent.change(screen.getByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['synthetic'], 'care.png', { type: 'image/png' })] } });
  expect(screen.getByRole('button', { name: 'Check-out hoàn tất ca' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Lưu nội dung chăm sóc' })).toBeEnabled();
  expect(api.uploadEvidence).not.toHaveBeenCalled();
});

test('server clock blocks early check-in before upload and opens at its exact boundary', async () => {
  const row = {visitId:'visit',version:2,state:'ASSIGNED',checklistItemIds:[],checklist:[],serverNow:'2026-11-12T13:29:59Z',
    startAt:'2026-11-12T14:00:00Z',endAt:'2026-11-12T14:15:00Z',checkInOpensAt:'2026-11-12T13:30:00Z',checkInClosesAt:'2026-11-12T14:15:00Z'};
  const api={execution:jest.fn().mockResolvedValue({data:row}),uploadEvidence:jest.fn(),executeVisit:jest.fn()};
  render(<VisitExecution api={api} visitId="visit"/>);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'),{target:{files:[new globalThis.File(['sample'],'care.png',{type:'image/png'})]}});
  const button=screen.getByRole('button',{name:'Check-in bắt đầu ca'});
  expect(button).toBeDisabled();fireEvent.click(button);expect(api.uploadEvidence).not.toHaveBeenCalled();
  expect(screen.getByText(/Chưa đến giờ check-in/)).toHaveTextContent('12/11/2026');
  await waitFor(()=>expect(button).toBeEnabled(),{timeout:2500});
});

test('selected evidence has a removable preview and revokes its private blob URL',async()=>{
  const api={execution:jest.fn().mockResolvedValue({data:{visitId:'visit',version:0,state:'ASSIGNED',checklistItemIds:[],checklist:[]}}),uploadEvidence:jest.fn()};
  render(<VisitExecution api={api} visitId="visit"/>);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'),{target:{files:[new globalThis.File(['sample'],'care.png',{type:'image/png'})]}});
  fireEvent.click(await screen.findByRole('button',{name:'Xem trước Ảnh bằng chứng đã chọn'}));
  expect(screen.getByRole('dialog',{name:'Ảnh bằng chứng đã chọn'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Đóng'}));
  fireEvent.click(screen.getByRole('button',{name:'Bỏ ảnh đã chọn'}));
  await waitFor(()=>expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic-care'));
  expect(api.uploadEvidence).not.toHaveBeenCalled();
});

test('stored check-in photo is fetched through the authenticated port and checklist uses saved service scope',async()=>{
  const api={execution:jest.fn().mockResolvedValue({data:{visitId:'visit',version:1,state:'IN_PROGRESS',checklistItemIds:['service-scope'],checklist:[],
    checklistItems:[{itemId:'service-scope',label:'Cắt móng an toàn cho bé'}],evidence:[{kind:'CHECK_IN',mediaId:'a'.repeat(64)}]}}),readEvidence:jest.fn().mockResolvedValue({blob:new globalThis.Blob(['sample'],{type:'image/png'})})};
  const {unmount}=render(<VisitExecution api={api} visitId="visit"/>);
  expect(await screen.findByLabelText('Cắt móng an toàn cho bé')).toBeVisible();
  expect(await screen.findByRole('button',{name:'Xem trước Ảnh check-in đã lưu'})).toBeVisible();
  expect(api.readEvidence).toHaveBeenCalledWith('a'.repeat(64),expect.objectContaining({signal:expect.anything()}));
  unmount();expect(URL.revokeObjectURL).toHaveBeenCalled();
});

test('ST-BKG-42 shows MSG82 toast with saved Vietnam check-in time after check-in', async () => {
  const api = {
    execution: jest.fn()
      .mockResolvedValueOnce({ data: { visitId: 'visit', version: 2, state: 'ASSIGNED', checklistItemIds: [], checklist: [] } })
      .mockResolvedValueOnce({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS', checkInAt: '2026-11-28T02:05:00.000Z', checklistItemIds: [], checklist: [] } }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'a'.repeat(64), state: 'READY' }),
    executeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS' } })
  };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['sample'], 'in.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Check-in bắt đầu ca' }));
  expect(await screen.findByText('Bạn đã check-in lúc 09:05.')).toBeVisible();
});

test('ST-BKG-42 preserves MSG82 toast when parent page unmounts and remounts VisitExecution on onChanged', async () => {
  const api = {
    execution: jest.fn()
      .mockResolvedValueOnce({ data: { visitId: 'visit-remount', version: 2, state: 'ASSIGNED', checklistItemIds: [], checklist: [] } })
      .mockResolvedValue({ data: { visitId: 'visit-remount', version: 3, state: 'IN_PROGRESS', checkInAt: '2026-11-28T02:15:00.000Z', checklistItemIds: [], checklist: [] } }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'a'.repeat(64), state: 'READY' }),
    executeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit-remount', version: 3, state: 'IN_PROGRESS' } })
  };
  let remount;
  const { rerender } = render(<VisitExecution key="1" api={api} visitId="visit-remount" onChanged={() => remount()} />);
  remount = () => rerender(<VisitExecution key="2" api={api} visitId="visit-remount" onChanged={() => {}} />);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['sample'], 'in.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Check-in bắt đầu ca' }));
  expect(await screen.findByText('Bạn đã check-in lúc 09:15.')).toBeVisible();
});

test('ST-BKG-42 does not show toast when follow-up execution reload fails', async () => {
  const api = {
    execution: jest.fn()
      .mockResolvedValueOnce({ data: { visitId: 'visit', version: 2, state: 'ASSIGNED', checklistItemIds: [], checklist: [] } })
      .mockRejectedValueOnce({ code: 'NETWORK_ERROR' }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'a'.repeat(64), state: 'READY' }),
    executeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS' } })
  };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['sample'], 'in.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Check-in bắt đầu ca' }));
  expect(await screen.findByText(/Chưa tải được tiến độ ca/)).toBeVisible();
  expect(screen.queryByText(/Bạn đã check-in lúc/)).not.toBeInTheDocument();
});

test('ST-BKG-44 shows MSG83 toast with saved Vietnam check-out time after check-out', async () => {
  const api = {
    execution: jest.fn()
      .mockResolvedValueOnce({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS', checkInAt: '2026-11-28T02:05:00.000Z',
        checklistItemIds: ['pet-condition'], checklist: [{ itemId: 'pet-condition', status: 'DONE' }], customerNote: 'Milo ăn ngoan.' } })
      .mockResolvedValueOnce({ data: { visitId: 'visit', version: 4, state: 'COMPLETED', checkInAt: '2026-11-28T02:05:00.000Z',
        checkOutAt: '2026-11-28T03:35:00.000Z', checklistItemIds: ['pet-condition'], checklist: [{ itemId: 'pet-condition', status: 'DONE' }], customerNote: 'Milo ăn ngoan.' } }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'b'.repeat(64), state: 'READY' }),
    executeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 4, state: 'COMPLETED' } })
  };
  render(<VisitExecution api={api} visitId="visit" />);
  fireEvent.change(await screen.findByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['sample'], 'out.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Check-out hoàn tất ca' }));
  expect(await screen.findByText('Bạn đã check-out lúc 10:35. Báo cáo chăm sóc đã được gửi cho khách.')).toBeVisible();
});

test('ST3-31 keeps check-out disabled until customer note is written and shows MSG01 on blur or when other items are ready', async () => {
  const api = {
    execution: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 3, state: 'IN_PROGRESS',
      checklistItemIds: ['pet-condition'], checklist: [{ itemId: 'pet-condition', status: 'DONE' }] } }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'b'.repeat(64), state: 'READY' }),
    executeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit', version: 4, state: 'COMPLETED' } })
  };
  render(<VisitExecution api={api} visitId="visit" />);
  const noteInput = await screen.findByLabelText('Ghi chú cho khách');
  const checkOutBtn = screen.getByRole('button', { name: 'Check-out hoàn tất ca' });
  expect(checkOutBtn).toBeDisabled();

  // Leaving the empty note field shows MSG01 under the box.
  fireEvent.blur(noteInput);
  let errorEl = document.getElementById('visit-customer-note-error');
  expect(errorEl).toBeVisible();
  expect(errorEl).toHaveTextContent('Trường này là bắt buộc.');
  expect(noteInput).toHaveAttribute('aria-invalid', 'true');

  // Whitespace-only note + photo still keeps Check-out disabled and shows MSG01.
  fireEvent.change(noteInput, { target: { value: '   ' } });
  fireEvent.change(screen.getByLabelText('Chụp hoặc chọn ảnh'), { target: { files: [new globalThis.File(['sample'], 'out.png', { type: 'image/png' })] } });
  expect(checkOutBtn).toBeDisabled();
  errorEl = document.getElementById('visit-customer-note-error');
  expect(errorEl).toBeVisible();
  expect(errorEl).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.uploadEvidence).not.toHaveBeenCalled();
  expect(api.executeVisit).not.toHaveBeenCalled();

  fireEvent.change(noteInput, { target: { value: 'Bé đã ăn đủ và ngủ ngoan.' } });
  expect(checkOutBtn).toBeEnabled();
  expect(document.getElementById('visit-customer-note-error')).toBeNull();
  fireEvent.click(checkOutBtn);
  await waitFor(() => expect(api.executeVisit).toHaveBeenCalledWith('visit', 'check-outs', {
    expectedVersion: 3,
    mediaId: 'b'.repeat(64),
    customerNote: 'Bé đã ăn đủ và ngủ ngoan.'
  }, expect.any(String)));
});

test('staged execution isolates check-in photo from EXECUTION and early Check-out lists missing steps with jump buttons', async () => {
  const petId = 'c'.repeat(24);
  const versionedRow = {
    visitId: 'visit',
    version: 4,
    state: 'IN_PROGRESS',
    checkInAt: '2026-11-28T02:00:00Z',
    evidence: [{ kind: 'CHECK_IN', mediaId: 'a'.repeat(64) }],
    checklistItemIds: [],
    checklist: [],
    workflow: {
      mode: 'VERSIONED',
      title: 'Cắt móng',
      revision: 4,
      completed: 1,
      total: 3,
      tasks: [
        {
          taskKey: `in:${petId}`,
          stepId: 'in',
          petId,
          petName: 'Bơ',
          status: 'COMPLETED',
          note: '',
          values: {},
          evidence: [],
          step: { stepId: 'in', title: 'Tiếp nhận', instructions: '', phase: 'CHECK_IN', scope: 'PER_PET', inputType: 'CONFIRMATION', required: true, canSkip: false, safetyCritical: false, customerVisible: true, fields: [], photoSlots: [] }
        },
        {
          taskKey: `care:${petId}`,
          stepId: 'care',
          petId,
          petName: 'Bơ',
          status: 'PENDING',
          note: '',
          values: {},
          evidence: [],
          step: { stepId: 'care', title: 'Quan sát móng', instructions: 'Kiểm tra kỹ', phase: 'EXECUTION', scope: 'PER_PET', inputType: 'NOTE', required: true, canSkip: false, safetyCritical: true, customerVisible: true, fields: [], photoSlots: [] }
        },
        {
          taskKey: `out:${petId}`,
          stepId: 'out',
          petId,
          petName: 'Bơ',
          status: 'PENDING',
          note: '',
          values: {},
          evidence: [],
          step: { stepId: 'out', title: 'Bàn giao cuối buổi', instructions: '', phase: 'CHECK_OUT', scope: 'PER_PET', inputType: 'CONFIRMATION', required: true, canSkip: false, safetyCritical: false, customerVisible: true, fields: [], photoSlots: [] }
        }
      ]
    }
  };
  const api = {
    execution: jest.fn().mockResolvedValue({ data: versionedRow }),
    readEvidence: jest.fn().mockResolvedValue({ blob: new globalThis.Blob(['img'], { type: 'image/png' }) })
  };
  render(<MemoryRouter><VisitExecution api={api} visitId="visit" /></MemoryRouter>);

  expect(await screen.findByRole('heading', { level: 4, name: 'Quan sát móng' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Check-out hoàn tất ca' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Xem trước Ảnh check-in đã lưu' })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Ghi chú (khách có thể xem)'), { target: { value: 'Bản nháp giữa ca' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Check-out' }));
  const missingBox = screen.getByText('Chưa thể hoàn tất check-out — còn thiếu các bước sau:').closest('.visit-execution__missing-box');
  expect(missingBox).toBeVisible();
  expect(missingBox).toHaveTextContent('Quan sát móng · Bơ');
  fireEvent.click(screen.getByRole('button', { name: 'Đi đến bước này' }));

  expect(await screen.findByLabelText('Ghi chú (khách có thể xem)')).toHaveValue('Bản nháp giữa ca');

  fireEvent.click(screen.getByRole('tab', { name: 'Đã check-in' }));
  expect(await screen.findByRole('button', { name: 'Xem trước Ảnh check-in đã lưu' })).toBeVisible();
});

test('workflow command pending state and idempotency key survive switching stage tabs', async () => {
  const petId = 'd'.repeat(24);
  const versionedRow = {
    visitId: 'visit',
    version: 3,
    state: 'IN_PROGRESS',
    startAt: new Date(Date.now() - 600000).toISOString(),
    endAt: new Date(Date.now() + 3600000).toISOString(),
    checkInAt: new Date(Date.now() - 300000).toISOString(),
    checkOutClosesAt: new Date(Date.now() + 7200000).toISOString(),
    serverNow: new Date().toISOString(),
    checklistItemIds: [],
    checklist: [],
    evidence: [],
    workflow: {
      mode: 'VERSIONED',
      templateId: 'e'.repeat(24),
      title: 'Cắt móng',
      revision: 1,
      total: 2,
      completed: 0,
      tasks: [
        {
          taskKey: 'nail:bo',
          stepId: 'nail',
          petId,
          petName: 'Bơ',
          status: 'PENDING',
          note: '',
          values: {},
          evidence: [],
          step: { stepId: 'nail', title: 'Quan sát móng', instructions: '', phase: 'EXECUTION', scope: 'PER_PET', inputType: 'NOTE', required: true, canSkip: false, safetyCritical: false, customerVisible: true, fields: [], photoSlots: [] }
        },
        {
          taskKey: 'out:bo',
          stepId: 'out',
          petId,
          petName: 'Bơ',
          status: 'PENDING',
          note: '',
          values: {},
          evidence: [],
          step: { stepId: 'out', title: 'Bàn giao cuối buổi', instructions: '', phase: 'CHECK_OUT', scope: 'PER_PET', inputType: 'CONFIRMATION', required: true, canSkip: false, safetyCritical: false, customerVisible: true, fields: [], photoSlots: [] }
        }
      ]
    }
  };
  const api = {
    execution: jest.fn().mockResolvedValue({ data: versionedRow }),
    saveWorkflowTask: jest.fn()
      .mockRejectedValueOnce({ code: 'TIMEOUT' })
      .mockResolvedValue({ data: { visitId: 'visit', version: 4, state: 'IN_PROGRESS' } })
  };
  render(<MemoryRouter><VisitExecution api={api} visitId="visit" /></MemoryRouter>);

  fireEvent.change(await screen.findByLabelText('Ghi chú (khách có thể xem)'), { target: { value: 'Kiểm tra an toàn' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn thành bước' }));
  await screen.findByText('Chưa xác định kết quả');
  const firstKey = api.saveWorkflowTask.mock.calls[0][2];

  // Switch to Check-out and back to Chăm sóc while command is pending
  fireEvent.click(screen.getByRole('tab', { name: 'Check-out' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Chăm sóc' }));

  const retryButton = await screen.findByRole('button', { name: 'Kiểm tra lại cùng thao tác' });
  fireEvent.click(retryButton);
  await waitFor(() => expect(api.saveWorkflowTask).toHaveBeenCalledTimes(2));
  expect(api.saveWorkflowTask.mock.calls[1][2]).toBe(firstKey);
});

test('selected pet filter persists across 1s clock ticks and draft edits', async () => {
  jest.useFakeTimers();
  try {
    const boId = '1'.repeat(24);
    const miloId = '2'.repeat(24);
    const versionedRow = {
      visitId: 'visit',
      version: 3,
      state: 'IN_PROGRESS',
      startAt: new Date(Date.now() - 600000).toISOString(),
      endAt: new Date(Date.now() + 3600000).toISOString(),
      checkInAt: new Date(Date.now() - 300000).toISOString(),
      checkOutClosesAt: new Date(Date.now() + 7200000).toISOString(),
      serverNow: new Date().toISOString(),
      checklistItemIds: [],
      checklist: [],
      evidence: [],
      workflow: {
        mode: 'VERSIONED',
        templateId: 'e'.repeat(24),
        title: 'Chăm sóc 2 bé',
        revision: 1,
        total: 2,
        completed: 0,
        tasks: [
          {
            taskKey: 'nail:bo',
            stepId: 'nail',
            petId: boId,
            petName: 'Bơ',
            status: 'PENDING',
            note: '',
            values: {},
            evidence: [],
            step: { stepId: 'nail', title: 'Quan sát móng', instructions: '', phase: 'EXECUTION', scope: 'PER_PET', inputType: 'NOTE', required: true, canSkip: false, safetyCritical: false, customerVisible: true, fields: [], photoSlots: [] }
          },
          {
            taskKey: 'brush:milo',
            stepId: 'brush',
            petId: miloId,
            petName: 'Milo',
            status: 'PENDING',
            note: '',
            values: {},
            evidence: [],
            step: { stepId: 'brush', title: 'Chải lông', instructions: '', phase: 'EXECUTION', scope: 'PER_PET', inputType: 'NOTE', required: false, canSkip: true, safetyCritical: false, customerVisible: true, fields: [], photoSlots: [] }
          }
        ]
      }
    };
    const api = { execution: jest.fn().mockResolvedValue({ data: versionedRow }) };
    render(<MemoryRouter><VisitExecution api={api} visitId="visit" /></MemoryRouter>);

    const miloFilter = await screen.findByRole('button', { name: 'Milo', exact: true });
    fireEvent.click(miloFilter);
    expect(miloFilter).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    expect(screen.getByRole('button', { name: 'Milo', exact: true })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByLabelText('Ghi chú (khách có thể xem)'), { target: { value: 'Giữ bộ lọc sau khi gõ' } });
    expect(screen.getByRole('button', { name: 'Milo', exact: true })).toHaveAttribute('aria-pressed', 'true');
  } finally {
    jest.useRealTimers();
  }
});

test('check-in and check-out photo pickers render Vietnamese controls, keep attributes, and support focus jump', async () => {
  const assignedApi = {
    execution: jest.fn().mockResolvedValue({
      data: { visitId: 'visit', version: 1, state: 'ASSIGNED', checklistItemIds: ['service-scope'], checklist: [] }
    }),
    uploadEvidence: jest.fn()
  };
  const { unmount } = render(<VisitExecution api={assignedApi} visitId="visit" />);
  const checkInInput = await screen.findByLabelText('Chụp hoặc chọn ảnh');
  expect(checkInInput).toHaveAttribute('id', 'visit-check-in-photo');
  expect(checkInInput).toHaveAttribute('accept', 'image/jpeg,image/png');
  expect(checkInInput).toHaveAttribute('capture', 'environment');
  expect(checkInInput).toHaveAttribute('aria-label', 'Chụp hoặc chọn ảnh');
  expect(screen.getByRole('button', { name: 'Chọn ảnh' })).toBeEnabled();
  expect(screen.getByText('Chưa chọn ảnh nào')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Đi tới mục này' }));
  expect(checkInInput).toHaveFocus();

  const clickSpy = jest.spyOn(checkInInput, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: 'Chọn ảnh' }));
  expect(clickSpy).toHaveBeenCalledTimes(1);
  clickSpy.mockRestore();

  fireEvent.change(checkInInput, {
    target: { files: [new globalThis.File(['synthetic'], 'checkin-milo.png', { type: 'image/png' })] }
  });
  expect(screen.getByRole('button', { name: 'Đổi ảnh' })).toBeVisible();
  expect(screen.getByText('checkin-milo.png')).toBeVisible();
  expect(screen.queryByText('Chưa chọn ảnh nào')).not.toBeInTheDocument();

  unmount();

  const inProgressApi = {
    execution: jest.fn().mockResolvedValue({
      data: {
        visitId: 'visit',
        version: 2,
        state: 'IN_PROGRESS',
        checklistSaved: true,
        checklistItemIds: ['service-scope'],
        checklist: [{ itemId: 'service-scope', status: 'DONE' }]
      }
    }),
    uploadEvidence: jest.fn()
  };
  render(<VisitExecution api={inProgressApi} visitId="visit" />);
  const checkOutInput = await screen.findByLabelText('Chụp hoặc chọn ảnh');
  expect(checkOutInput).toHaveAttribute('accept', 'image/jpeg,image/png');
  expect(checkOutInput).toHaveAttribute('capture', 'environment');
  expect(screen.getByRole('button', { name: 'Chọn ảnh' })).toBeEnabled();
  expect(screen.getByText('Chưa chọn ảnh nào')).toBeVisible();
  fireEvent.change(checkOutInput, {
    target: { files: [new globalThis.File(['synthetic'], 'checkout-milo.jpg', { type: 'image/jpeg' })] }
  });
  expect(screen.getByRole('button', { name: 'Đổi ảnh' })).toBeVisible();
  expect(screen.getByText('checkout-milo.jpg')).toBeVisible();
});
