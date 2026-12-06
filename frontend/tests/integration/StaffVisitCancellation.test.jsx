import { beforeAll, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { VisitBoard } from '../../src/pages/staff/visit-board/VisitBoard.jsx';
import { IncidentDetailsPage } from '../../src/pages/incidents/IncidentDetailsPage.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const sessionAdapter = {
  getCsrfToken: () => 'synthetic-csrf',
  resolve: async () => ({ status: 'authenticated', user: { id: 'staff-1', roles: ['STAFF'] } })
};

describe('Group 1 — Staff Visit Cancellation UI (IT-N15, IT-N35, IT-N19)', () => {
  test('IT-CNL-03 (IT-N15): Visit Board Needs action opens Staff Cancel Visit dialog, validates MSG01, shows MSG133', async () => {
    const visitId = 'a'.repeat(24);
    const cancelVisit = jest.fn(async () => ({
      data: {
        visitId,
        visitState: 'CANCELLED',
        lateFeeVnd: 0,
        refundVnd: 250000,
        messageCode: 'MSG133'
      }
    }));
    const api = {
      visitBoard: jest.fn(async () => ({
        data: {
          tab: 'needs-action',
          counts: { needsAction: 1, needsActionLimited: false },
          items: [{
            id: visitId,
            bookingId: 'b'.repeat(24),
            bookingCode: 'BK-2612-0101',
            version: 0,
            serviceName: 'Chăm sóc tại nhà',
            startAt: '2026-12-06T14:00:00.000Z',
            endAt: '2026-12-06T15:00:00.000Z',
            areaCode: 'HN-CG',
            state: 'SCHEDULED',
            customerName: 'Nguyễn Thị Hoa',
            sitterId: null,
            sitterName: null,
            reasons: [{ code: 'NO_SITTER_24H', late: false, ms: 6 * 3600000 }],
            staffCancelReasons: ['NO_SITTER_12H']
          }],
          hasMore: false,
          nextCursor: null
        }
      })),
      cancelVisit
    };

    render(
      <MemoryRouter>
        <SessionProvider adapter={sessionAdapter}>
          <VisitBoard api={api} tab="needs" onTab={jest.fn()} workAreas={[{ code: 'HN-CG', label: 'Cầu Giấy' }]} />
        </SessionProvider>
      </MemoryRouter>
    );

    const cancelButton = await screen.findByRole('button', { name: 'Huỷ buổi' });
    fireEvent.click(cancelButton);

    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByLabelText(/Lý do huỷ/);
    const options = within(select).getAllByRole('option').map(o => o.value);
    expect(options).toEqual(['NO_SITTER_12H']);

    // Submit without message -> MSG01 under field, no request sent
    fireEvent.click(within(dialog).getByRole('button', { name: 'Huỷ buổi' }));
    expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeVisible();
    expect(cancelVisit).not.toHaveBeenCalled();

    // Fill message and submit -> MSG133
    fireEvent.change(within(dialog).getByLabelText(/Lời nhắn cho khách/), {
      target: { value: 'Chưa có người chăm sóc phù hợp, Paw World hoàn đủ 100%.' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Huỷ buổi' }));

    await waitFor(() => expect(cancelVisit).toHaveBeenCalledWith(
      visitId,
      expect.objectContaining({
        expectedVersion: 0,
        reasonCode: 'NO_SITTER_12H',
        customerMessage: 'Chưa có người chăm sóc phù hợp, Paw World hoàn đủ 100%.'
      }),
      expect.any(String)
    ));
    expect(await screen.findByText('Đã huỷ buổi, không tính phí. Khách đã được báo.')).toBeVisible();
  });

  test('IT-LVA-02 (IT-N35): 30m late visit in Needs action offers both Giao lại and Huỷ buổi (only 30m reason)', async () => {
    const visitId = 'c'.repeat(24);
    const cancelVisit = jest.fn(async () => ({
      data: {
        visitId,
        visitState: 'CANCELLED',
        lateFeeVnd: 0,
        refundVnd: 200000,
        messageCode: 'MSG133'
      }
    }));
    const api = {
      visitBoard: jest.fn(async () => ({
        data: {
          tab: 'needs-action',
          counts: { needsAction: 1, needsActionLimited: false },
          items: [{
            id: visitId,
            bookingId: 'd'.repeat(24),
            bookingCode: 'BK-2612-0102',
            version: 2,
            serviceName: 'Dắt chó đi dạo',
            startAt: '2026-12-06T07:00:00.000Z',
            endAt: '2026-12-06T08:00:00.000Z',
            areaCode: 'HN-CG',
            state: 'ASSIGNED',
            customerName: 'Trần Văn Nam',
            sitterId: 'e'.repeat(24),
            sitterName: 'Phạm Sitter',
            reasons: [{ code: 'NOT_CHECKED_IN_30M', late: true, ms: 35 * 60000 }],
            staffCancelReasons: ['SITTER_NO_SHOW_30M']
          }],
          hasMore: false,
          nextCursor: null
        }
      })),
      cancelVisit
    };

    render(
      <MemoryRouter>
        <SessionProvider adapter={sessionAdapter}>
          <VisitBoard api={api} tab="needs" onTab={jest.fn()} workAreas={[{ code: 'HN-CG', label: 'Cầu Giấy' }]} />
        </SessionProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('link', { name: 'Giao lại' })).toBeVisible();
    const cancelButton = screen.getByRole('button', { name: 'Huỷ buổi' });
    fireEvent.click(cancelButton);

    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByLabelText(/Lý do huỷ/);
    expect(within(select).getAllByRole('option').map(o => o.value)).toEqual(['SITTER_NO_SHOW_30M']);
  });

  test('IT-CNL-04 / IT-FE15-UC48-13 (IT-N19): IncidentDetailsPage for ACCESS incident opens Cancel Visit with both fault options and displays MSG165 with 30% fee amount', async () => {
    const caseId = '1'.repeat(24);
    const visitId = '2'.repeat(24);
    let current = {
      id: caseId,
      code: 'SC-111111111111',
      visitId,
      kind: 'INCIDENT',
      state: 'OPEN',
      version: 0,
      category: 'ACCESS',
      severity: 'HIGH',
      urgency: 'URGENT',
      description: 'Cửa khoá ngoài, không gọi được khách sau 15 phút.',
      evidenceRefs: [],
      timeline: [],
      createdAt: '2026-12-06T08:00:00.000Z',
      sitter: { id: '3'.repeat(24), displayName: 'Lê Sitter' },
      customer: { id: '4'.repeat(24), displayName: 'Nguyễn Khách' },
      booking: { id: '5'.repeat(24), code: 'BK-2612-0103' },
      visit: { id: visitId, version: 1, state: 'ASSIGNED', startAt: '2026-12-06T08:00:00.000Z', endAt: '2026-12-06T09:00:00.000Z', serviceName: 'Chăm sóc tại nhà' },
      canCancelVisit: true,
      visitCancelled: false,
      billing: { status: 'AVAILABLE', basisAmountVnd: 250000, approvedTotalVnd: 0, remainingVnd: 250000 },
      visitBilling: { paidPriceVnd: 250000, alreadyWaived: false, canWaive: true },
      suspensionProposal: null,
      proposal: null,
      moneyDecision: null
    };

    const api = {
      get: jest.fn(async () => ({ data: current })),
      readEvidence: jest.fn(),
      cancelVisit: jest.fn(async () => {
        current = { ...current, canCancelVisit: false, visitCancelled: true, visit: { ...current.visit, state: 'CANCELLED', version: 2 }, visitBilling: { ...current.visitBilling, alreadyWaived: true, canWaive: false } };
        return {
          data: {
            visitId,
            visitState: 'CANCELLED',
            grossVnd: 300000,
            lateFeeVnd: 90000,
            refundVnd: 160000,
            messageCode: 'MSG165'
          }
        };
      })
    };

    render(
      <MemoryRouter initialEntries={[`/cases/${caseId}`]}>
        <SessionProvider adapter={sessionAdapter}>
          <Routes>
            <Route path="/cases/:caseId" element={<IncidentDetailsPage api={api} />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    );

    const openCancelBtn = await screen.findByRole('button', { name: 'Huỷ buổi' });
    fireEvent.click(openCancelBtn);

    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByLabelText(/Lý do huỷ/);
    expect(within(select).getAllByRole('option').map(o => o.value)).toEqual([
      'CANNOT_ENTER_CUSTOMER_FAULT',
      'CANNOT_ENTER_NOT_CUSTOMER_FAULT'
    ]);

    fireEvent.change(select, { target: { value: 'CANNOT_ENTER_CUSTOMER_FAULT' } });
    fireEvent.change(within(dialog).getByLabelText(/Lời nhắn cho khách/), {
      target: { value: 'Người chăm sóc không vào được nhà sau 15 phút chờ.' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Huỷ buổi' }));

    await waitFor(() => expect(api.cancelVisit).toHaveBeenCalledWith(
      visitId,
      expect.objectContaining({
        expectedVersion: 1,
        reasonCode: 'CANNOT_ENTER_CUSTOMER_FAULT',
        incidentId: caseId,
        customerMessage: 'Người chăm sóc không vào được nhà sau 15 phút chờ.'
      }),
      expect.any(String)
    ));

    // Verify MSG165 displays exact 30% fee amount (90.000) and "phần còn lại được hoàn"
    const feedback = await screen.findByText(/90\.000/);
    expect(feedback.textContent).toMatch(/phần còn lại được hoàn/i);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Huỷ buổi' })).toBeNull();
      expect(screen.queryByText(/Tính tiền buổi này/)).toBeNull();
    });
  });
});
