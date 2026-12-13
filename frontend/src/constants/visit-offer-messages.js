const vietnam = { timeZone: 'Asia/Ho_Chi_Minh' };
const date = new Intl.DateTimeFormat('en-GB', { ...vietnam, day: '2-digit', month: '2-digit', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { ...vietnam, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const VISIT_OFFER_MESSAGES = Object.freeze({
  MSG24: 'Buổi này không còn dành cho bạn: đã có người nhận, lời mời đã hết hạn hoặc bạn đã có buổi khác vào giờ này.',
  MSG26: startAt => `Bạn đã nhận buổi ngày ${date.format(new Date(startAt))} lúc ${time.format(new Date(startAt))}.`,
  MSG91: (name, deadline) => `Đã gửi lời mời cho ${name}. Hạn phản hồi là ${time.format(new Date(deadline))}.`
});
