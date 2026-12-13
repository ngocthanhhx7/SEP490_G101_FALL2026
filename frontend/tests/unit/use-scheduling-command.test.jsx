import { act, renderHook, waitFor } from '@testing-library/react';
import { useSchedulingCommand } from '../../src/hooks/useSchedulingCommand.js';
import { formatStaffDispatchError } from '../../src/utils/dispatch-format.js';

describe('FE-SCHED-CMD-01 useSchedulingCommand', () => {
  test('UTCID01 calls the command once, clears the key, and refreshes after success', async () => {
    const onSuccess = jest.fn(), work = jest.fn().mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useSchedulingCommand(onSuccess));
    await act(async () => result.current.execute(work));
    expect(work).toHaveBeenCalledTimes(1); expect(work.mock.calls[0][0]).toMatch(/^schedule:/);
    expect(result.current).toMatchObject({ busy: false, pending: false, message: 'Đã xác nhận.', messageTone: 'success' }); expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  test('UTCID02 blocks a duplicate command while the first call is running', async () => {
    let settle; const work = jest.fn(() => new Promise(resolve => { settle = resolve; }));
    const { result } = renderHook(() => useSchedulingCommand());
    act(() => { result.current.execute(work); result.current.execute(work); });
    expect(work).toHaveBeenCalledTimes(1); await act(async () => settle({ ok: true }));
  });
  test('manual full-time assignment displays the required confirmation with sitter name', async () => {
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(async () => ({ data: { state: 'ASSIGNED', sitterName: 'Lan' } })));
    expect(result.current.message).toBe('Đã giao buổi cho Lan. Người chăm sóc và khách đã được thông báo.');
  });

  test('UTCID03 retains work and key after a pending response for retry', async () => {
    const work = jest.fn().mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(work)); const key = work.mock.calls[0][0];
    expect(result.current.pending).toBe(true); expect(result.current.messageTone).toBe('pending'); await act(async () => result.current.retry());
    expect(work.mock.calls[1][0]).toBe(key);
  });

  test('clears completed feedback without replaying a completed operation', async () => {
    const work = jest.fn().mockResolvedValue({ data: {} });
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(work));
    act(() => result.current.clearMessage());
    expect(result.current.message).toBeNull();
    expect(result.current.messageTone).toBeNull();
    await act(async () => result.current.retry());
    expect(work).toHaveBeenCalledTimes(1);
  });

  test('does not clear uncertain feedback or its original retry key', async () => {
    const work = jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValueOnce({ data: {} });
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(work));
    const key = work.mock.calls[0][0];
    act(() => result.current.clearMessage());
    expect(result.current.message).toContain('Chưa nhận được xác nhận');
    expect(result.current.pending).toBe(true);
    await act(async () => result.current.retry());
    expect(work.mock.calls[1][0]).toBe(key);
  });

  test('UTCID04 retains work and key after an uncertain network failure', async () => {
    const work = jest.fn().mockRejectedValueOnce({ code: 'NETWORK_ERROR' }).mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(work)); const key = work.mock.calls[0][0];
    expect(result.current.message).toContain('Chưa nhận được xác nhận'); expect(result.current.messageTone).toBe('pending'); await act(async () => result.current.retry());
    expect(work.mock.calls[1][0]).toBe(key);
  });

  test('UTCID05 shows the mapped deterministic error and does not retain pending state', async () => {
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(() => Promise.reject({ code: 'CHECKLIST_REQUIRED', status: 422 })));
    await waitFor(() => expect(result.current).toMatchObject({ pending: false, messageTone: 'error', message: 'Cần lưu đủ nội dung chăm sóc trước khi check-out.' }));
  });

  test('ACTION_CHANGED shows reload guidance and clears pending state', async () => {
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(() => Promise.reject({ code: 'ACTION_CHANGED', status: 409 })));
    await waitFor(() => expect(result.current).toMatchObject({ pending: false, messageTone: 'error', message: 'Điều kiện giao ca đã thay đổi. Hãy kiểm tra lại danh sách rồi xác nhận.' }));
  });

  test('sets messageTone to pending on HTTP 202 response and resets to success after retry', async () => {
    const work = jest.fn().mockResolvedValueOnce({ status: 202 }).mockResolvedValueOnce({ ok: true });
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(work));
    expect(result.current).toMatchObject({ pending: true, messageTone: 'pending', message: 'Đang chờ xác nhận.' });
    await act(async () => result.current.retry());
    expect(result.current).toMatchObject({ pending: false, messageTone: 'success', message: 'Đã xác nhận.' });
  });

  test('formats MSG46 and MSG45 with sitter name when formatError is configured for staff dispatch', async () => {
    const options = {
      formatError: (error, context) => formatStaffDispatchError(error?.code, error?.sitterName ?? context?.sitterName)
    };
    const { result } = renderHook(() => useSchedulingCommand(undefined, options));
    await act(async () => result.current.execute(() => Promise.reject({ code: 'SLOT_UNAVAILABLE', status: 409 }), { sitterName: 'Nguyễn Minh Anh' }));
    expect(result.current).toMatchObject({
      pending: false,
      messageTone: 'error',
      message: 'Nguyễn Minh Anh đã có buổi khác vào giờ này nên không thể chọn.'
    });

    await act(async () => result.current.execute(() => Promise.reject({ code: 'WORK_AREA_MISMATCH', status: 409 }), { sitterName: 'Nguyễn Minh Anh' }));
    expect(result.current).toMatchObject({
      pending: false,
      messageTone: 'error',
      message: 'Nguyễn Minh Anh không thể nhận buổi này (Ngoài khu vực đã đăng ký). Vui lòng chọn người chăm sóc khác.'
    });
  });

  test('keeps default SLOT_UNAVAILABLE wording on screens without staff dispatch formatter', async () => {
    const { result } = renderHook(() => useSchedulingCommand());
    await act(async () => result.current.execute(() => Promise.reject({ code: 'SLOT_UNAVAILABLE', status: 409 })));
    expect(result.current).toMatchObject({
      pending: false,
      messageTone: 'error',
      message: 'Lịch này đã có công việc khác.'
    });
  });
});
