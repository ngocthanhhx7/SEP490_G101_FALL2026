
export const VISIT_WITHDRAWAL_REASON_LABELS = Object.freeze({
  ILLNESS: 'Ốm, không đi được',
  FAMILY_EMERGENCY: 'Việc gia đình đột xuất',
  SCHEDULE_CONFLICT: 'Trùng lịch khác',
  OTHER: 'Lý do khác'
});

export const VISIT_WITHDRAWAL_REASON_CODES = Object.freeze(Object.keys(VISIT_WITHDRAWAL_REASON_LABELS));

const vietnam = { timeZone: 'Asia/Ho_Chi_Minh' };
const date = new Intl.DateTimeFormat('en-GB', { ...vietnam, day: '2-digit', month: '2-digit', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { ...vietnam, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const formatWithdrawalDate = value => date.format(new Date(value));
export const formatWithdrawalTime = value => time.format(new Date(value));
export const VISIT_WITHDRAWAL_MESSAGES = Object.freeze({
  MSG56: startAt => {
    const parsed = startAt ? new Date(startAt) : null;
    if (!parsed || !Number.isFinite(parsed.getTime())) {
      return 'Đã gửi yêu cầu rút khỏi buổi. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.';
    }
    return `Đã gửi yêu cầu rút khỏi buổi ngày ${formatWithdrawalDate(parsed)} lúc ${formatWithdrawalTime(parsed)}. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.`;
  },
  MSG57: startAt => `Bạn đã rút khỏi buổi ngày ${formatWithdrawalDate(startAt)} lúc ${formatWithdrawalTime(startAt)}.`
});
export const OFFER_DECLINE_MESSAGES = Object.freeze({
  MSG01: 'Trường này là bắt buộc.',
  MSG79: startAt => `Bạn đã từ chối buổi ngày ${formatWithdrawalDate(startAt)} lúc ${formatWithdrawalTime(startAt)}.`
});
