import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SitterVisitPage } from '../../src/pages/sitter/SitterVisitPage.jsx';

test('chỉ bấm xem mới tải ghi chú một lần, làm mới hồ sơ mỗi 30 giây không gọi lại API', async () => {
  jest.useFakeTimers();
  try {
    const visitId = '507f1f77bcf86cd799439099';
    const serverNow = '2026-10-30T02:30:00.000Z';
    const api = {
      assignedVisitSummary: jest.fn().mockResolvedValue({
        data: {
          visitId,
          state: 'ASSIGNED',
          version: 1,
          serviceName: 'Chăm sóc tại nhà',
          location: 'HOME',
          startAt: '2026-10-30T03:00:00.000Z',
          endAt: '2026-10-30T04:00:00.000Z',
          handoverPending: false,
          canWithdraw: false
        }
      }),
      care: jest.fn().mockResolvedValue({
        data: {
          visitId,
          version: 'a'.repeat(64),
          acknowledged: true,
          accessOpensAt: '2026-10-30T02:00:00.000Z',
          accessExpiresAt: null,
          pets: [{ id: 'pet-1', name: 'Milo', careProfile: {} }],
          careInstructions: {
            version: 1,
            confirmedAt: '2026-10-29T10:00:00.000Z',
            acknowledgedAt: '2026-10-30T02:05:00.000Z',
            requiresAcknowledgement: false,
            pets: [{ petId: 'pet-1', name: 'Milo', feeding: '1 bữa', behavior: 'Hiền' }],
            tasks: []
          }
        },
        meta: { serverNow }
      }),
      accessNotes: jest.fn().mockResolvedValue({
        data: { visitId, privateAccessNotes: 'Cổng sau mã 2468', expiresAt: null }
      }),
      visitExecution: jest.fn().mockResolvedValue({
        data: {
          visitId,
          state: 'ASSIGNED',
          version: 1,
          pets: [{ id: 'pet-1', name: 'Milo' }],
          checklist: [],
          media: []
        }
      }),
      visitTravel: jest.fn().mockResolvedValue({ data: { enabled: false } })
    };

    render(
      <MemoryRouter>
        <SitterVisitPage api={api} visitId={visitId} />
      </MemoryRouter>
    );

    await screen.findByRole('heading', { name: /Chăm sóc tại nhà/ });
    const manualButton = await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' });
    expect(api.accessNotes).not.toHaveBeenCalled();
    fireEvent.click(manualButton);
    expect(await screen.findByText('Cổng sau mã 2468')).toBeVisible();
    expect(api.accessNotes).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(31000); });
    await act(async () => { jest.advanceTimersByTime(31000); });
    await waitFor(() => expect(api.care.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(screen.getByText('Cổng sau mã 2468')).toBeVisible();
    expect(api.accessNotes).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
