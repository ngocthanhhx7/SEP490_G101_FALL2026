import { describe, expect, test } from '@jest/globals';
import { ApiError } from '../../src/services/api-client.js';
import {
  GROOMING_HAND_BACK_FALLBACK_ERRORS,
  MSG32
} from '../../src/constants/grooming-messages.js';
import {
  GROOMING_HAND_BACK_ACTIONS,
  groomingHandBackErrorMessage
} from '../../src/utils/grooming-hand-back-errors.js';

const RAW_CODE_PATTERN = /^[A-Z][A-Z0-9_]+$/;

const TABLE_CODES = [
  'GROOMING_VIETQR_UNAVAILABLE',
  'GROOMING_VIETQR_ALREADY_PAID',
  'COMMAND_PENDING',
  'FIXTURE_PAYMENT_SIMULATED_ONLY',
  'GROOMING_ALREADY_PAID',
  'GROOMING_PAYMENT_REQUIRED',
  'GROOMING_NO_OUTSTANDING_BALANCE',
  'GROOMING_PETS_NOT_HANDED_BACK',
  'GROOMING_HAND_BACK_NOT_READY',
  'GROOMING_ALREADY_DELIVERED',
  'GROOMING_NO_PICKUP',
  'GROOMING_PAYMENT_REVIEW_REQUIRED',
  'VERSION_CONFLICT',
  'VALIDATION_FAILED',
  'FORBIDDEN',
  'RESOURCE_NOT_FOUND',
  'UNAUTHENTICATED',
  'CSRF_REJECTED',
  'CSRF_NOT_READY',
  'NETWORK_ERROR',
  'TIMEOUT',
  'HTTP_ERROR',
  'SERVICE_UNAVAILABLE'
];

describe('groomingHandBackErrorMessage', () => {
  test.each([
    ['GROOMING_VIETQR_UNAVAILABLE', 502, 'cancelQr', MSG32],
    ['GROOMING_VIETQR_UNAVAILABLE', 503, 'createQr', MSG32],
    ['GROOMING_VIETQR_ALREADY_PAID', 409, 'cancelQr', 'Khách đã thanh toán mã này. Bấm Kiểm tra thanh toán.'],
    ['COMMAND_PENDING', 409, 'cancelQr', 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.'],
    ['COMMAND_PENDING', 409, 'createQr', 'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.'],
    ['FIXTURE_PAYMENT_SIMULATED_ONLY', 409, 'createQr', 'Giao dịch mô phỏng không tạo mã VietQR PayOS thật.'],
    ['GROOMING_ALREADY_PAID', 409, 'cash', 'Lịch hẹn này đã thu đủ tiền.'],
    ['GROOMING_PAYMENT_REQUIRED', 409, 'close', 'Lịch hẹn vẫn còn tiền chưa thu. Vui lòng thu đủ hoặc chọn Trả thú, ghi nợ.'],
    ['GROOMING_NO_OUTSTANDING_BALANCE', 409, 'unpaid', 'Lịch hẹn không còn số tiền cần ghi nợ.'],
    ['GROOMING_PETS_NOT_HANDED_BACK', 409, 'close', 'Vui lòng đánh dấu đã trả đủ tất cả thú cưng trước khi đóng lịch.'],
    ['GROOMING_PETS_NOT_HANDED_BACK', 409, 'unpaid', 'Vui lòng đánh dấu đã trả đủ tất cả thú cưng trước khi ghi nợ.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'cash', 'Chỉ thu tiền khi tất cả thú cưng trong lịch đã kết thúc.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'createQr', 'Chỉ thu tiền khi tất cả thú cưng trong lịch đã kết thúc.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'cancelQr', 'Không có mã VietQR đang chờ để huỷ.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'close', 'Chỉ đóng lịch khi tất cả thú cưng đã hoàn tất.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'unpaid', 'Chỉ ghi nợ khi tất cả thú cưng đã kết thúc.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'markPet', 'Chỉ đánh dấu trả thú khi mọi bé trong lịch đã kết thúc.'],
    ['GROOMING_HAND_BACK_NOT_READY', 409, 'delivered', 'Chỉ xác nhận đã trả tận nhà khi mọi bé đã hoàn tất.'],
    ['GROOMING_ALREADY_DELIVERED', 409, 'delivered', 'Lịch hẹn này đã được xác nhận trả tận nhà.'],
    ['GROOMING_NO_PICKUP', 409, 'delivered', 'Lịch hẹn này không sử dụng dịch vụ đón và trả tận nhà.'],
    ['GROOMING_PAYMENT_REVIEW_REQUIRED', 409, 'cash', 'Khoản thu của lịch cần được kiểm tra trước khi thao tác tiếp.'],
    ['VERSION_CONFLICT', 409, 'cash', 'Lịch hẹn vừa thay đổi. Vui lòng tải lại lịch và kiểm tra trước khi thao tác lại.'],
    ['VALIDATION_FAILED', 422, 'cash', 'Số tiền thu, tip hoặc tiền khách đưa không hợp lệ. Vui lòng kiểm tra lại.'],
    ['VALIDATION_FAILED', 422, 'createQr', 'Số tiền thu, tip hoặc tiền khách đưa không hợp lệ. Vui lòng kiểm tra lại.'],
    ['VALIDATION_FAILED', 422, 'markPet', GROOMING_HAND_BACK_FALLBACK_ERRORS.markPet],
    ['VALIDATION_FAILED', 422, 'cancelQr', GROOMING_HAND_BACK_FALLBACK_ERRORS.cancelQr],
    ['VALIDATION_FAILED', 422, 'close', GROOMING_HAND_BACK_FALLBACK_ERRORS.close],
    ['VALIDATION_FAILED', 422, 'unpaid', GROOMING_HAND_BACK_FALLBACK_ERRORS.unpaid],
    ['VALIDATION_FAILED', 422, 'delivered', GROOMING_HAND_BACK_FALLBACK_ERRORS.delivered],
    ['FORBIDDEN', 403, 'close', 'Bạn không có quyền thực hiện thao tác này.'],
    ['RESOURCE_NOT_FOUND', 404, 'markPet', 'Không tìm thấy lịch hẹn. Vui lòng tải lại danh sách.'],
    ['UNAUTHENTICATED', 401, 'cash', 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'],
    ['CSRF_REJECTED', 403, 'close', 'Phiên thao tác đã hết hạn. Vui lòng tải lại trang rồi thử lại.'],
    ['CSRF_NOT_READY', 0, 'createQr', 'Phiên thao tác đã hết hạn. Vui lòng tải lại trang rồi thử lại.']
  ])('maps real ApiError(%s, %i) for action %s to approved Vietnamese text', (code, status, action, expected) => {
    const failure = new ApiError(code, status);
    expect(failure.message).toBe(code);
    const result = groomingHandBackErrorMessage(failure, action);
    expect(result).toBe(expected);
    expect(result).not.toBe(code);
    expect(result).not.toMatch(RAW_CODE_PATTERN);
  });

  test.each(GROOMING_HAND_BACK_ACTIONS)(
    'returns action fallback for unknown code, network/timeout, non-ApiError and undefined on %s',
    action => {
      const expected = GROOMING_HAND_BACK_FALLBACK_ERRORS[action];
      expect(groomingHandBackErrorMessage(new ApiError('SOMETHING_NEW', 500), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(new ApiError('SERVICE_UNAVAILABLE', 503), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(new ApiError('NETWORK_ERROR', 0), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(new ApiError('TIMEOUT', 0), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(new ApiError('ABORTED', 0), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(new ApiError('INVALID_RESPONSE', 502), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(new TypeError('Failed to fetch'), action)).toBe(expected);
      expect(groomingHandBackErrorMessage(undefined, action)).toBe(expected);
      expect(groomingHandBackErrorMessage(null, action)).toBe(expected);
    }
  );

  test('never reads failure.message even on plain objects with custom message strings', () => {
    expect(groomingHandBackErrorMessage({ status: 503, message: 'RAW_SERVER_DETAIL' }, 'close'))
      .toBe('Không thể đóng lịch hẹn.');
    expect(groomingHandBackErrorMessage({ status: 409, code: 'COMMAND_PENDING', message: 'SHOULD_NOT_APPEAR' }, 'createQr'))
      .toBe('Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.');
  });

  test('maps generic HTTP_ERROR statuses 401, 403, 404, 422 without leaking HTTP_ERROR', () => {
    expect(groomingHandBackErrorMessage(new ApiError('HTTP_ERROR', 401), 'cash'))
      .toBe('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    expect(groomingHandBackErrorMessage(new ApiError('HTTP_ERROR', 403), 'close'))
      .toBe('Bạn không có quyền thực hiện thao tác này.');
    expect(groomingHandBackErrorMessage(new ApiError('HTTP_ERROR', 404), 'markPet'))
      .toBe('Không tìm thấy lịch hẹn. Vui lòng tải lại danh sách.');
    expect(groomingHandBackErrorMessage(new ApiError('HTTP_ERROR', 422), 'cash'))
      .toBe('Số tiền thu, tip hoặc tiền khách đưa không hợp lệ. Vui lòng kiểm tra lại.');
    expect(groomingHandBackErrorMessage(new ApiError('HTTP_ERROR', 422), 'close'))
      .toBe('Không thể đóng lịch hẹn.');
    expect(groomingHandBackErrorMessage(new ApiError('HTTP_ERROR', 502), 'cancelQr'))
      .toBe(MSG32);
  });

  test('ignores Object.prototype keys and unknown action names safely', () => {
    expect(groomingHandBackErrorMessage(new ApiError('constructor', 400), 'close'))
      .toBe('Không thể đóng lịch hẹn.');
    expect(groomingHandBackErrorMessage(new ApiError('SOMETHING_NEW', 500), 'unknownAction'))
      .toBe('Không thể thực hiện thao tác lúc này. Vui lòng thử lại.');
  });

  test('guard: no combination of action and known error code ever produces a raw code string', () => {
    for (const action of GROOMING_HAND_BACK_ACTIONS) {
      for (const code of TABLE_CODES) {
        const message = groomingHandBackErrorMessage(new ApiError(code, 409), action);
        expect(typeof message).toBe('string');
        expect(message.trim().length).toBeGreaterThan(0);
        expect(message).not.toMatch(RAW_CODE_PATTERN);
        expect(message).not.toContain(code);
      }
    }
  });
});
