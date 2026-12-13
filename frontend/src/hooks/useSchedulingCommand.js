import { useRef, useState } from 'react';

const errors = {
  INCIDENT_REVIEW_REQUIRED: 'Cần xử lý sự cố đang mở trước khi tiếp tục nhiệm vụ hoặc kết thúc ca.',
  WORKFLOW_INCOMPLETE: 'Còn thiếu nhiệm vụ hoặc vị trí ảnh bắt buộc. Chọn bước chưa hoàn tất để bổ sung.',
  WORKFLOW_ORDER_REQUIRED: 'Cần hoàn tất bước bắt buộc trước đó trong cùng giai đoạn.',
  WORKFLOW_TASK_LOCKED: 'Nhiệm vụ đã khóa; bước bị chặn cần điều phối cho phép thử lại.',
  WORKFLOW_BRANCH_INCOMPLETE: 'Mỗi nhánh loài/địa điểm phải có bước bắt buộc ở cả ba giai đoạn.',
  WORKFLOW_STORAGE_NOT_READY: 'Chưa cấp phát storage quy trình đã được rà soát.',
  WORKFLOW_INVALID: 'Kiểm tra thứ tự giai đoạn, mã bước và cấu hình ảnh/trường dữ liệu.',
  WORKFLOW_UNSAFE_SKIP: 'Bước an toàn hoặc tiếp nhận/bàn giao không được phép bỏ qua.',
  WORKFLOW_SKIP_FORBIDDEN: 'Bước này không được bỏ qua theo quy trình.',
  WORKFLOW_WINDOW_CLOSED: 'Ngoài thời gian được phép ghi nhận ca.',
  CARE_INSTRUCTIONS_NOT_ACKNOWLEDGED: 'Cần đọc và xác nhận hướng dẫn chăm sóc trước.',
  IMAGE_DIMENSIONS_EXCEEDED: 'Ảnh vượt 4 megapixel. Giảm kích thước ảnh trước khi gửi.',
  VISIT_MEDIA_QUOTA_EXCEEDED: 'Đã dùng hết lượt tải ảnh của giai đoạn này. Liên hệ điều phối nếu còn thiếu bằng chứng.',
  IMAGE_PROCESSING_BUSY: 'Hệ thống đang xử lý ảnh. Vui lòng thử lại sau ít phút.',
  HANDOVER_REQUIRED: 'Cần xác nhận bàn giao ca trước khi check-in.',
  PREPAYMENT_REQUIRED: 'Chưa có đủ thanh toán trả trước đã xác minh. Liên hệ điều phối.',
  INVALID_STATE: 'Trạng thái hoặc thời gian ca không còn phù hợp. Tải lại tiến độ để kiểm tra.',
  SOURCE_RECONCILIATION_REQUIRED: 'Dữ liệu ca cần được điều phối đối chiếu trước khi tiếp tục.',
  CHECK_IN_TOO_EARLY: 'Chưa đến giờ check-in. Có thể bắt đầu từ 30 phút trước ca.',
  CHECK_OUT_DEADLINE_PASSED: 'Đã quá hạn check-out. Cần liên hệ điều phối để đối chiếu ca.',
  CHECKLIST_REQUIRED: 'Cần lưu đủ nội dung chăm sóc trước khi check-out.',
  CHECK_OUT_NOTE_REQUIRED: 'Cần lưu ghi chú cho khách trước khi check-out.',
  CHECKLIST_ALREADY_SAVED: 'Checklist đã được lưu. Tải lại tiến độ để xem nội dung đã lưu.',
  CHECKLIST_PHOTO_REQUIRED: 'Checklist của buổi cũ cần ảnh đã lưu hoặc lý do cho việc không thực hiện.',
  CHECKLIST_INVALID: 'Nội dung chăm sóc chưa đầy đủ; mục không thực hiện cần ghi rõ lý do.',
  EVIDENCE_NOT_READY: 'Ảnh bằng chứng chưa sẵn sàng. Kiểm tra ảnh đã tải lên.',
  EVIDENCE_ALREADY_USED: 'Ảnh đã được dùng làm bằng chứng. Chọn ảnh khác cho thao tác này.',
  INVALID_PRIVATE_IMAGE: 'Chọn ảnh JPG hoặc PNG, tối đa 5 MB.',
  SHIFT_START_REACHED: 'Ca đã đến giờ. Cần khách xác nhận lịch mới trước khi mời người nhận ca.',
  NO_ELIGIBLE_SITTER: 'Chưa có nhân viên phù hợp với khu vực và ca này.',
  INSUFFICIENT_DISPATCH_CANDIDATES: 'Chưa đủ 5 người phù hợp cho đợt mời tự động.',
  SITTER_ALREADY_INVITED: 'Người này đã được mời cho ca này. Hãy chọn người khác.',
  DIRECTED_SCHEDULE_REVIEW_REQUIRED: 'Nhân viên khách chỉ định chưa có ca phù hợp. Cần thống nhất lại lịch với khách.',
  STAFF_REVIEW_REQUIRED: 'Cần nhân viên điều phối xem lại lịch và các lời mời đã gửi.',
  SYSTEM_DISPATCH_IN_PROGRESS: 'Hệ thống đang tìm người nhận ca. Chỉ điều phối thủ công khi ca cần hỗ trợ.',
  DAY_ORIGIN_MISSING: 'Chưa có điểm xuất phát cho ngày làm việc. Cần cập nhật trước khi mời tự động.',
  CONTRACT_REQUIRED: 'Hợp đồng đã ký chưa bao phủ thời gian làm việc.',
  CONTRACT_HOURS_EXCEEDED: 'Ca này vượt giờ làm việc thông thường hoặc giờ trong hợp đồng.',
  WORK_AREA_MISMATCH: 'Ca nằm ngoài khu vực nhân viên đã đăng ký.',
  OUTSIDE_WORKING_HOURS: 'Ca nằm ngoài thời gian nhân viên đã đăng ký.',
  SLOT_UNAVAILABLE: 'Lịch này đã có công việc khác.',
  SERVICE_CAPABILITY_REQUIRED: 'Cần Staff xác nhận năng lực thực hiện dịch vụ này.',
  PET_CAPABILITY_MISMATCH: 'Điều kiện chăm sóc thú cưng chưa phù hợp với năng lực nhân viên.',
  TRAVEL_REVIEW_REQUIRED: 'Cần dữ liệu hành trình hiện hành để sắp xếp các địa điểm khác nhau.',
  TRAVEL_TIME_CONFLICT: 'Chưa đủ thời gian di chuyển và bàn giao giữa các ca.',
  DAY_OFF: 'Nhân viên đã có ngày nghỉ được xác nhận.',
  PAYMENT_REQUIRED: 'Cần xác minh đủ thanh toán trước khi gửi hoặc nhận lời mời.',
  VISIT_ALREADY_ASSIGNED: 'Buổi đã có người nhận.',
  VISIT_UNAVAILABLE: 'Ca chưa sẵn sàng nhận việc. Kiểm tra thanh toán và kế hoạch chăm sóc.',
  WITHDRAWAL_MODE_CHANGED: 'Thời gian còn lại đã thay đổi. Kiểm tra hộp thoại mới rồi xác nhận lại.',
  WITHDRAWAL_ALREADY_REQUESTED: 'Buổi này đã có yêu cầu rút đang chờ nhân viên.',
  SITTER_WITHDREW: 'Người chăm sóc này vừa rút khỏi buổi.',
  OFFER_EXPIRED: 'Lời mời đã hết hạn.', VERSION_CONFLICT: 'Dữ liệu đã thay đổi. Hãy tải lại.',
  SCHEDULING_STORAGE_NOT_READY: 'Chức năng lịch làm việc chưa được kích hoạt đầy đủ.',
  ACTION_CHANGED: 'Điều kiện giao ca đã thay đổi. Hãy kiểm tra lại danh sách rồi xác nhận.'
};
export function useSchedulingCommand(onSuccess, options) {
  const operation = useRef(null), locked = useRef(false);
  const [busy, setBusy] = useState(false), [pending, setPending] = useState(false),
    [message, setMessage] = useState(null), [messageTone, setMessageTone] = useState(null);
  const execute = async (work, context) => {
    if (locked.current) return;
    if (work && pending) return;
    if (work) operation.current = { work, key: `schedule:${globalThis.crypto.randomUUID()}`, context };
    if (!operation.current) return;
    locked.current = true; setBusy(true); setMessage(null); setMessageTone(null);
    try {
      const result = await operation.current.work(operation.current.key);
      if (result?.pending || result?.status === 202) {
        setPending(true); setMessage('Đang chờ xác nhận.'); setMessageTone('pending'); return;
      }
      operation.current = null; setPending(false);
      setMessage(result?.data?.state === 'ASSIGNED' && result.data.sitterName
        ? `Đã giao buổi cho ${result.data.sitterName}. Người chăm sóc và khách đã được thông báo.`
        : 'Đã xác nhận.');
      setMessageTone('success');
      onSuccess?.(result);
    } catch (error) {
      const uncertain = !error.status || error.status >= 500 || ['NETWORK_ERROR', 'TIMEOUT', 'HTTP_ERROR', 'INVALID_RESPONSE'].includes(error.code);
      const currentContext = operation.current?.context;
      setPending(uncertain);
      if (!uncertain) operation.current = null;
      const formatted = !uncertain ? options?.formatError?.(error, currentContext) : null;
      setMessage(uncertain ? 'Chưa nhận được xác nhận. Kiểm tra lại cùng yêu cầu.' : formatted ?? options?.errorMessages?.[error.code] ?? errors[error.code] ?? 'Chưa thể thực hiện. Kiểm tra dữ liệu và tải lại.');
      setMessageTone(uncertain ? 'pending' : 'error');
    } finally { locked.current = false; setBusy(false); }
  };
  const clearMessage = () => {
    if (!locked.current && !pending) { setMessage(null); setMessageTone(null); }
  };
  return { execute, retry: () => execute(), busy, pending, message, messageTone, clearMessage };
}
