const introduction = 'Chào bạn! Mình là Pô — trợ lý Corgi của PawWorld 🐾';
const capabilities = 'Pô có thể hướng dẫn bạn chọn và đặt dịch vụ chăm sóc, xem lịch đã đặt, mua và theo dõi đơn hàng, tìm cửa hàng hoặc liên hệ hỗ trợ.';

const identity = /(?:^| )(?:ban la ai|po la ai|ban la con gi|(?:ban|po) ten (?:la )?gi|ten (?:cua )?(?:ban|po) la gi|ban goi la gi|ten gi|gioi thieu (?:ban|ve ban|mot chut))(?= |$)/;
const greeting = /^(?:xin chao|chao(?: buoi (?:sang|trua|chieu|toi))?|hello|hi|hey|alo)(?: (?:ban|po|moi nguoi))?(?: (?:khoe khong|nha|nhe|a|oi))?$|^po (?:oi|a)$/;
const help = /(?:^| )(?:(?:ban|po|tro ly) (?:co the )?(?:lam (?:duoc )?gi|(?:giup|ho tro|giup do)(?: duoc)? (?:gi|nhung gi|(?:toi|minh|ban) (?:gi|viec gi|nhung gi|duoc gi)))|co the (?:lam (?:duoc )?gi|giup (?:gi|toi viec gi|minh viec gi))|(?:co|gom) (?:nhung )?(?:chuc nang|tinh nang) gi)(?= |$)/;
const thanks = /^(?:cam on|thanks|thank you)(?: (?:po|ban))?(?: (?:nhieu|nha|nhe|a))*$/;

const conversation = {
  introduction: { title: introduction, text: capabilities },
  capabilities: { title: 'Pô giúp bạn những việc này 🐾', text: capabilities },
  thanks: { title: 'Pô rất vui được giúp bạn 🐾', text: 'Khi cần tìm dịch vụ, đơn hàng hay địa chỉ, bạn cứ gọi Pô nhé.' }
};

export function answerConversation(message) {
  if (identity.test(message) || greeting.test(message)) return conversation.introduction;
  if (help.test(message)) return conversation.capabilities;
  if (thanks.test(message)) return conversation.thanks;
  return null;
}

const contextual = {
  booking: [
    [/^(?:con |vay )?(?:gia(?: bao nhieu| thi sao| the nao)?|bao nhieu tien|chi phi(?: the nao| bao nhieu| thi sao)?)(?: (?:vay|a))?$/,
      'Bạn mở dịch vụ mình chọn và xem phần giá. Khi đặt lịch, hệ thống hiển thị số tiền theo lựa chọn để bạn kiểm tra trước khi xác nhận.'],
    [/^(?:con |vay )?(?:can )?chuan bi (?:gi|nhung gi)(?: (?:vay|a))?$/,
      'Bạn mở chi tiết dịch vụ để xem yêu cầu chuẩn bị. Khi đặt lịch, hãy kiểm tra hồ sơ của bé và thêm lời dặn về thói quen chăm sóc nếu cần.']
  ],
  products: [
    [/^(?:con |vay )?(?:gia(?: bao nhieu| thi sao| the nao)?|bao nhieu tien)(?: (?:vay|a))?$/,
      'Bạn mở trang chi tiết món đồ để xem giá và tình trạng hiện tại. Giỏ hàng hiển thị lại thông tin để bạn kiểm tra trước khi đặt.']
  ],
  orders: [
    [/^(?:con |vay )?(?:bao gio den|bao gio giao|giao bao lau|giao toi dau)(?: (?:vay|a))?$/,
      'Để xem đơn đang ở đâu, bạn đăng nhập rồi mở đơn cụ thể trong Đơn mua hàng. Trạng thái giao hoặc nhận tại cửa hàng được hiển thị ở đó.']
  ]
};

export function answerFollowUp(message, topic) {
  return contextual[topic]?.find(([pattern]) => pattern.test(message))?.[1];
}
