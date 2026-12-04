import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useSession } from '../../src/contexts/SessionContext.jsx';
import { OperationalReportsPage } from '../../src/pages/admin/OperationalReportsPage.jsx';
import { reportPeriod } from '../../src/pages/admin/operational-report-period.js';
import { createOperationalReportApi } from '../../src/services/operational-report-api.js';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: jest.fn() }));

const paid = { id: 'payment:one', at: '2026-12-04T01:00:00Z', reference: 'BK-DEMO', customerName: 'Demo customer',
  amountVnd: 500000, tipVnd: 0, method: 'PAYOS', state: 'PAID' };
const failed = { ...paid, id: 'failed:two', reference: 'BK-FAIL', state: 'FAILED' };
const dataFor = (query, extra = {}) => ({
  from: query.from, to: query.to, tab: query.tab, asOf: '2026-12-04T02:00:00Z',
  counts: { bookings: 1, visits: 0, payments: 2, refunds: 0 },
  totals: { newBookings: 1, visits: {total:0,done:0,cancelled:0,notStarted:0,inProgress:0,other:0},
    appointments: {total:0,done:0,cancelled:0,noShow:0,other:0},
    receivedVnd: 500000, tipVnd: 0, refundsVnd: 0, reconciliationCount: 0, failedCount: 1 },
  items: query.tab === 'payments' ? [paid, failed] : [], nextCursor: null, ...extra
});
const mockApi = (make = dataFor) => ({ read: jest.fn(async query => ({data:make(query)})) });
beforeEach(() => useSession.mockReturnValue({status:'authenticated',user:{id:'admin-1',roles:['ADMIN']}}));

test.each([
  ['today','2026-12-04','2026-12-04'], ['week','2026-11-28','2026-12-04'],
  ['month','2026-12-01','2026-12-31'], ['previousMonth','2026-11-01','2026-11-30']
])('Vietnam period %s', (preset,from,to) => {
  expect(reportPeriod(preset,Date.parse('2026-12-03T18:00:00Z'))).toEqual({from,to});
});
test('month preset handles year boundary and leap February', () => {
  expect(reportPeriod('previousMonth',Date.parse('2026-01-01T00:00:00Z'))).toEqual({from:'2025-12-01',to:'2025-12-31'});
  expect(reportPeriod('previousMonth',Date.parse('2024-03-01T00:00:00Z'))).toEqual({from:'2024-02-01',to:'2024-02-29'});
});
test('initial report shows all summaries and paid/failed rows', async () => {
  const api = mockApi();
  render(<OperationalReportsPage api={api}/>);
  expect(await screen.findByText('BK-DEMO')).toBeInTheDocument();
  expect(screen.getByText('Thất bại')).toBeInTheDocument();
  expect(screen.getByText('Lịch tại cửa hàng')).toBeInTheDocument();
  expect(screen.getByText('Hoàn tiền ghi nhận')).toBeInTheDocument();
  expect(api.read).toHaveBeenCalledWith(expect.objectContaining({...reportPeriod(),tab:'payments',limit:20,cursor:null}));
});
test('presets and custom dates reload server data, change tab', async () => {
  const api = mockApi();
  render(<OperationalReportsPage api={api}/>);
  await screen.findByText('BK-DEMO');
  for (const [label,preset] of [['Hôm nay','today'],['Tháng này','month'],['Tháng trước','previousMonth'],['7 ngày qua','week']]) {
    fireEvent.click(screen.getByRole('button',{name:label}));
    await waitFor(()=>expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining(reportPeriod(preset))));
  }
  fireEvent.change(screen.getByLabelText(/Từ ngày/),{target:{value:'2026-11-01'}});
  fireEvent.change(screen.getByLabelText(/Đến ngày/),{target:{value:'2026-11-03'}});
  fireEvent.click(screen.getByRole('button',{name:'Áp dụng'}));
  await waitFor(()=>expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining({from:'2026-11-01',to:'2026-11-03'})));
  fireEvent.click(screen.getByRole('button',{name:/Hoàn tiền/}));
  await waitFor(()=>expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining({tab:'refunds',cursor:null})));
  expect(await screen.findByText('Không có dòng dữ liệu trong mục này.')).toBeInTheDocument();
});
test('genuinely empty report renders MSG141', async () => {
  const api = mockApi(q=>{const d=dataFor(q); return {...d,counts:{bookings:0,visits:0,payments:0,refunds:0},items:[],totals:{...d.totals,newBookings:0,receivedVnd:0,failedCount:0}};});
  render(<OperationalReportsPage api={api}/>);
  expect(await screen.findByText('Không có dữ liệu trong khoảng thời gian này.')).toBeInTheDocument();
});
test('cursor paging resets when changing tabs and refresh', async () => {
  const api=mockApi(q=>dataFor(q,{nextCursor:q.tab==='payments'&&!q.cursor?'next_cursor':null,items:q.tab==='payments'?[q.cursor?failed:paid]:[]}));
  render(<OperationalReportsPage api={api}/>);
  await screen.findByText('BK-DEMO');
  fireEvent.click(screen.getByRole('button',{name:'Sau'}));
  await screen.findByText('BK-FAIL');
  expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining({cursor:'next_cursor'}));
  fireEvent.click(screen.getByRole('button',{name:'Tải lại'}));
  await screen.findByText('BK-DEMO');
  expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining({cursor:null}));
  fireEvent.click(screen.getByRole('button',{name:/Lịch đặt \(/}));
  await waitFor(()=>expect(api.read).toHaveBeenLastCalledWith(expect.objectContaining({tab:'bookings',cursor:null})));
});
test('source failure shows retry, not fake totals', async () => {
  const api={read:jest.fn().mockRejectedValueOnce(Object.assign(new Error('unavailable'),{status:503,code:'REPORT_SOURCE_UNAVAILABLE'})).mockImplementation(async q=>({data:dataFor(q)}))};
  render(<OperationalReportsPage api={api}/>);
  expect(await screen.findByText('Chưa tải được báo cáo')).toBeInTheDocument();
  expect(screen.queryByText('Lịch đặt mới')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Thử lại'}));
  expect(await screen.findByText('BK-DEMO')).toBeInTheDocument();
});
test.each(['STAFF','SALE_STAFF','CUSTOMER','PET_SITTER'])('blocks %s without read',role=>{
  useSession.mockReturnValue({status:'authenticated',user:{id:'other',roles:[role]}});
  const api=mockApi();render(<OperationalReportsPage api={api}/>);
  expect(screen.getByText('Bạn không có quyền xem báo cáo')).toBeInTheDocument();
  expect(api.read).not.toHaveBeenCalled();
});
test('transport sends scoped GET and rejects mismatched totals', async () => {
  const q={from:'2026-12-01',to:'2026-12-04',tab:'payments'};
  const request=jest.fn().mockResolvedValueOnce({data:dataFor(q)}).mockResolvedValueOnce({data:dataFor(q,{counts:{bookings:4,visits:0,payments:2,refunds:0}})});
  const api=createOperationalReportApi({request});
  expect((await api.read(q)).data.items).toHaveLength(2);
  expect(request).toHaveBeenCalledWith('/admin/operational-reports?from=2026-12-01&to=2026-12-04&tab=payments&limit=20',expect.any(Object));
  await expect(api.read(q)).rejects.toThrow('Invalid report response');
});
