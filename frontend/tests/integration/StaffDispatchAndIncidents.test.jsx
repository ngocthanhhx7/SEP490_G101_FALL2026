import { describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EmployeeDispatchPage } from '../../src/pages/staff/EmployeeDispatchPage.jsx';
import { AllVisitsTable } from '../../src/pages/staff/visit-board/AllVisitsTable.jsx';
import { DispatchSitterPicker } from '../../src/pages/staff/DispatchSitterPicker.jsx';
import { IncidentListPage } from '../../src/pages/incidents/IncidentListPage.jsx';
import { createIncidentApi } from '../../src/services/incident-api.js';

describe('Group 2 — Visit Board late highlight (IT-N34), Assign Sitter ranking (IT-N12), Incident List R3 15.2.1 (ST3-17)', () => {
  test('IT-LVA-01 (IT-N34): Today and All tabs highlight 15m late visits in red row styling', async () => {
    const lateVisit = {
      id: 'a'.repeat(24),
      bookingId: 'b'.repeat(24),
      bookingCode: 'BK-LATE-01',
      serviceName: 'Chăm sóc tại nhà',
      startAt: '2026-12-06T08:45:00.000Z',
      endAt: '2026-12-06T09:45:00.000Z',
      areaCode: 'HN-CG',
      state: 'ASSIGNED',
      customerName: 'Nguyễn Văn A',
      sitterId: 'c'.repeat(24),
      sitterName: 'Lê Sitter',
      late: true
    };
    const api = {
      queue: jest.fn(async () => ({
        data: {
          items: [],
          workAreas: [{ code: 'HN-CG', label: 'Cầu Giấy' }],
          today: {
            date: '2026-12-06',
            asOf: '2026-12-06T09:00:00.000Z',
            summary: { total: 1, completed: 0, inProgress: 0, late: 1 },
            hasMore: false,
            items: [lateVisit]
          }
        }
      })),
      visitBoard: jest.fn(async () => ({
        data: {
          tab: 'all',
          counts: { needsAction: 0, needsActionLimited: false },
          items: [lateVisit],
          hasMore: false,
          nextCursor: null
        }
      }))
    };

    const { unmount } = render(
      <MemoryRouter>
        <EmployeeDispatchPage api={api} initialTab="today" />
      </MemoryRouter>
    );
    const todayCell = await screen.findByText('Chưa check-in, cần kiểm tra');
    expect(todayCell.closest('tr')).toHaveClass('visit-board__row--late');
    unmount();

    render(
      <MemoryRouter>
        <AllVisitsTable api={api} filters={{}} workAreas={[{ code: 'HN-CG', label: 'Cầu Giấy' }]} />
      </MemoryRouter>
    );
    const allCell = await screen.findByText('Chưa check-in, cần kiểm tra');
    expect(allCell.closest('tr')).toHaveClass('visit-board__row--late');
  });

  test('IT-ASN-01 (IT-N12): DispatchSitterPicker shows latest automatic ranking above eligible list and collapses blocked list when eligible candidates exist', async () => {
    const sitter1 = '1'.repeat(24);
    const blocked1 = '2'.repeat(24);
    const row = {
      id: '3'.repeat(24),
      startAt: '2026-12-06T12:00:00.000Z',
      version: 1,
      dispatchRanking: {
        at: '2026-12-06T08:50:00.000Z',
        minimumRequested: 5,
        eligibleCount: 1,
        invitedCount: 1,
        policyVersion: 2,
        candidates: [{
          sitterId: sitter1,
          displayName: 'Trần Minh An',
          rank: 1,
          score: 88.5,
          invited: true,
          breakdown: [
            { key: 'fit', points: 28, maximum: 30 },
            { key: 'travel', points: 22, maximum: 25 },
            { key: 'quality', points: 18, maximum: 20 },
            { key: 'reliability', points: 12.5, maximum: 15 },
            { key: 'workload', points: 8, maximum: 10 }
          ]
        }]
      },
      latestOffers: []
    };
    const api = {
      candidates: jest.fn(async () => ({
        data: {
          items: [{ sitterId: sitter1, displayName: 'Trần Minh An', employmentType: 'FULL_TIME', canAssignDirectly: true }],
          blocked: [{ sitterId: blocked1, displayName: 'Phạm Bận Lịch', reason: 'CONFIRMED_VISIT_CONFLICT' }]
        }
      })),
      invite: jest.fn()
    };

    render(
      <MemoryRouter initialEntries={['/staff/dispatch']}>
        <DispatchSitterPicker row={row} api={api} command={{ busy: false, pending: false, execute: jest.fn() }} />
      </MemoryRouter>
    );

    expect(await screen.findByText('Xếp hạng tự động gần nhất')).toBeVisible();
    expect(screen.getByText(/88,5 \/ 100/)).toBeVisible();
    // Blocked list starts collapsed when eligible candidates exist and expands on toggle
    expect(screen.queryByText('Phạm Bận Lịch')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Chưa đủ điều kiện (1)' }));
    expect(screen.getByText('Phạm Bận Lịch')).toBeVisible();
    expect(screen.getByText(/Trùng lịch/i)).toBeVisible();
  });

  test('ST-CAS-01 (ST3-17): IncidentListPage follows R3 15.2.1 with 4 tabs, free-text search, 5 types, no ObjectId visitId input, overdue highlight and MSG94', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce({
        data: {
          counts: { open: 1, underReview: 2, resolved: 1, all: 4 },
          items: [{
            id: 'case-overdue-1',
            code: 'SC-OVERDUE01',
            visitId: 'v'.repeat(24),
            kind: 'INCIDENT',
            state: 'OPEN',
            category: 'ACCESS',
            description: 'Không vào được nhà.',
            createdAt: '2026-12-01T08:00:00.000Z',
            openDays: 5,
            overdueOver3Days: true,
            booking: { id: 'b'.repeat(24), code: 'BK-2612-0500' },
            visit: { id: 'v'.repeat(24), startAt: '2026-12-01T08:00:00.000Z', endAt: '2026-12-01T09:00:00.000Z' },
            customer: { id: 'c'.repeat(24), displayName: 'Nguyễn Khách' },
            sitter: { id: 's'.repeat(24), displayName: 'Lê Sitter' },
            reporter: { id: 's'.repeat(24), displayName: 'Lê Sitter', role: 'PET_SITTER' }
          }],
          nextCursor: null
        }
      })
      .mockResolvedValueOnce({
        data: {
          counts: { open: 1, underReview: 2, resolved: 1, all: 4 },
          items: [],
          nextCursor: null
        }
      });

    render(
      <MemoryRouter>
        <IncidentListPage api={createIncidentApi({ request: send })} operational />
      </MemoryRouter>
    );

    expect(await screen.findByText('SC-OVERDUE01')).toBeVisible();
    // No raw ObjectId "Mã buổi chăm sóc" input
    expect(screen.queryByLabelText(/Mã buổi chăm sóc/i)).toBeNull();
    // 4 tabs with counts
    expect(screen.getByRole('tab', { name: /Đang mở \(1\)/ })).toBeVisible();
    expect(screen.getByRole('tab', { name: /Đang xử lý \(2\)/ })).toBeVisible();
    expect(screen.getByRole('tab', { name: /Đã xử lý \(1\)/ })).toBeVisible();
    expect(screen.getByRole('tab', { name: /Tất cả \(4\)/ })).toBeVisible();
    // 5-type filter options
    const typeSelect = screen.getByLabelText(/Loại sự cố/i);
    expect(within(typeSelect).getAllByRole('option').map(o => o.value)).toEqual([
      '',
      'HEALTH_OBSERVATION',
      'ACCESS',
      'PROPERTY',
      'MISSING_PET',
      'OTHER'
    ]);
    // Table columns & overdue > 3 days in red
    expect(screen.getByText('BK-2612-0500')).toBeVisible();
    expect(screen.getByText('Nguyễn Khách')).toBeVisible();
    expect(screen.getByText(/Mở 5 ngày/)).toHaveClass('incident-overdue');
    expect(screen.getByRole('link', { name: 'Xem' })).toHaveAttribute('href', '/cases/case-overdue-1');

    // Search with no results -> MSG94
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'KHONG-TON-TAI' } });
    fireEvent.submit(screen.getByRole('searchbox').closest('form'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Không tìm thấy sự cố nào.')).toBeVisible();
  });
});
