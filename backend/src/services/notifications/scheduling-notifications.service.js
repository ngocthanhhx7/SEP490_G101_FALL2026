import { HANDOVER_WINDOW_MS, lateCheckInExempt } from '../care/visit-handover-policy.service.js';
import { visitEmailFields } from './visit-email.service.js';
import { fixtureOperatorFilter, hasAnyFixtureAccount, loadFixtureUserIds } from '../fixture-isolation.service.js';
import { Types } from 'mongoose';
import { DEMO_WORK_AREAS } from '../../constants/demo-work-areas.js';
import { digest } from '../../validators/pet-care.validator.js';
import { vietnamDayMonthYear, vietnamTimeDate } from '../../utils/vietnam-date.js';

const DEMO_AREA_LABELS = new Map(DEMO_WORK_AREAS.map(({ code, label }) => [code, label]));

const dayTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', hourCycle: 'h23' });

const assignedTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const assignedDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });

// Recipient-specific wording where one event reaches people with different roles.
const roleMessages = {
  VisitReassigned: { PET_SITTER: 'Điều phối đã giao buổi này cho người chăm sóc khác. Bạn không cần thực hiện buổi này.' }
};

const withdrawalEvents = new Set(['VisitWithdrawalRequested', 'VisitWithdrawalApproved', 'VisitWithdrawalRejected']);

const messages = {
  VisitPetPickedUp: ['Đã đón thú cưng', 'Cửa hàng đã đón thú cưng của bạn.'],
  VisitPetReturned: ['Đã trả thú cưng', 'Cửa hàng đã đưa thú cưng của bạn về nhà.'],
  VisitCheckInLate: ['Buổi chăm sóc trễ check-in', 'Buổi đã quá giờ bắt đầu 15 phút nhưng người chăm sóc chưa check-in.'],
  VisitHandoverRequired: ['Cần xác nhận bàn giao', 'Hãy đọc và xác nhận bàn giao trước khi check-in.'],
  VisitReassigned: ['Đã đổi người chăm sóc', 'Điều phối đã sắp xếp người chăm sóc khác cho buổi này. Thời gian và địa điểm không đổi.'],
  VisitHandoverConfirmed: ['Đã xác nhận bàn giao', 'Người chăm sóc thay thế đã xác nhận bàn giao buổi.'],
  VisitWithdrawalRequested: ['Yêu cầu rút ca cần xử lý', 'Đã có yêu cầu rút buổi chăm sóc. Người phụ trách hiện tại vẫn giữ buổi trong lúc chờ duyệt.'],
  VisitWithdrawn: ['Ca đang được sắp xếp lại', 'Người chăm sóc đã rút ca. Lịch chỉ định cần khách xác nhận người thay thế.'],
  VisitWithdrawalApproved: ['Đã xử lý yêu cầu rút ca', 'Nhân viên đã chấp nhận yêu cầu rút. Ca được đưa về điều phối; người thay thế chưa được xác nhận.'],
  VisitWithdrawalRejected: ['Kết quả yêu cầu rút ca', 'Yêu cầu rút chưa được chấp nhận. Vui lòng xem kết quả và liên hệ điều phối.'],
  VisitClosureVerificationRequired: ['Buổi chờ xác minh dịch vụ', 'Nhân viên đã đóng buổi thiếu check-out. Quản trị cần đối chiếu bằng chứng và giờ làm thực tế.'],
  VisitClosureVerified: ['Đã đối chiếu buổi chăm sóc', 'Quản trị đã ghi nhận kết quả đối chiếu bằng chứng. Xem thông tin buổi để kiểm tra kết quả.'],
  VisitEndingSoon: ['Sắp kết thúc buổi chăm sóc', 'Còn khoảng 5 phút đến giờ kết thúc. Hãy kiểm tra công việc và hoàn tất báo cáo, ảnh check-out khi xong.'],
  VisitCheckOutReminder: ['Nhắc hoàn tất check-out', 'Buổi đã quá giờ dự kiến 15 phút nhưng chưa có check-out. Hãy hoàn tất báo cáo thực tế hoặc liên hệ điều phối nếu cần hỗ trợ.'],
  VisitCompletionReviewRequired: ['Cần xác minh kết thúc buổi', 'Buổi đã quá giờ kết thúc 2 giờ nhưng chưa có check-out. Cần nhân viên hoặc quản trị xác minh; chưa tự xác nhận hoàn thành.'],
  OfferCreated: ['Lời mời chăm sóc mới', 'Bạn có lời mời nhận ca đang chờ phản hồi.'],
  OfferAccepted: ['Đã nhận ca chăm sóc', 'Người chăm sóc đã xác nhận nhận ca.'],
  VisitAssignedDirectly: ['Đã giao buổi chăm sóc', 'Buổi chăm sóc đã có người phụ trách.'],
  DispatchReviewRequired: ['Ca chăm sóc cần điều phối', 'Hệ thống chưa tìm được người nhận ca. Vui lòng kiểm tra và sắp xếp người chăm sóc.'],
  ScheduleProposed: ['Xác nhận lịch chăm sóc mới', 'Nhân viên đã đề xuất lịch thay thế. Vui lòng kiểm tra và xác nhận.'],
  CustomerScheduleConfirmed: ['Đã xác nhận lịch thay thế', 'Khách hàng đã xác nhận lịch mới. Lời mời nhận ca đã được tạo.']
};

// Runs in the same transaction as the operational event; command replay cannot
// create a second notification or commit a notification for a rolled back offer.
export function createSchedulingNotifications({ col, clock = Date.now }) {
  async function offerCreatedMessage(event, visit, booking, session) {
    const startAt = visit.startAt ? new Date(visit.startAt) : null;
    if (!startAt || !Number.isFinite(startAt.getTime())) return messages.OfferCreated[1];
    const offer = /^[a-f0-9]{24}$/i.test(String(event.offerId ?? ''))
      ? await col('employeevisitoffers')?.findOne?.(
        { _id: new Types.ObjectId(event.offerId) },
        { session, projection: { deadline: 1, expiresAt: 1, areaCode: 1 }, maxTimeMS: 2000 }
      )
      : null;
    const rawDeadline = offer?.deadline ?? offer?.expiresAt ?? null;
    const deadline = rawDeadline ? new Date(rawDeadline) : null;
    if (!deadline || !Number.isFinite(deadline.getTime())) return messages.OfferCreated[1];
    const areaCode = visit.areaCode ?? offer?.areaCode ?? booking?.areaCode ?? null;
    const areaDoc = areaCode
      ? await col('serviceareas')?.findOne?.({ _id: areaCode }, { session, projection: { label: 1 }, maxTimeMS: 2000 })
      : null;
    const areaLabel = areaDoc?.label ?? DEMO_AREA_LABELS.get(areaCode) ?? visit.snapshots?.serviceAreaLabel ?? visit.areaLabel ?? areaCode ?? 'khu vực đã đặt';
    const visitDate = vietnamDayMonthYear(startAt);
    const deadlineDate = vietnamDayMonthYear(deadline);
    const deadlineText = deadlineDate && deadlineDate !== visitDate
      ? vietnamTimeDate(deadline)
      : assignedTime.format(deadline);
    return `Lời mời nhận buổi mới ngày ${visitDate} tại ${areaLabel}. Vui lòng trả lời trước ${deadlineText}.`;
  }
  async function lateCheckInMessage(visit, booking, session) {
    const name = async userId => userId
      ? (await col('users').findOne({ _id: userId }, { session, projection: { displayName: 1 } }))?.displayName : null;
    const customer = await name(visit.customerId ?? booking?.customerId);
    const sitter = await name(visit.sitterId);
    return `Buổi lúc ${vietnamTimeDate(visit.startAt)} chưa check-in sau 15 phút. Khách hàng: ${customer ?? 'chưa rõ tên'}. Người chăm sóc: ${sitter ?? 'chưa rõ tên'}.`;
  }
  return { async publish(event, session) {
    if (!messages[event.type]) return;
    const visit = await col('visits').findOne({ _id: new Types.ObjectId(event.visitId) }, { session });
    if (!visit) return;
    const booking = await col('bookings').findOne({ _id: visit.bookingId }, { session });
    const recipients = [];
    const reassignedWithdrawal = event.type === 'VisitWithdrawalApproved' && event.detail?.reassigned === true;
    const automaticRejection = event.type === 'VisitWithdrawalRejected' && event.detail?.automatic === true;
    const customerVisitLink = booking?._id
      ? '/account/bookings/' + String(booking._id) + '/visits/' + String(visit._id)
      : null;
    if (['VisitPetPickedUp', 'VisitPetReturned'].includes(event.type) && booking?.customerId)
      recipients.push({ id: String(booking.customerId), role: 'CUSTOMER', to: customerVisitLink });
    if (!reassignedWithdrawal && ['VisitEndingSoon', 'VisitCheckOutReminder', 'VisitCompletionReviewRequired', 'VisitClosureVerified', 'VisitWithdrawalRequested', 'VisitWithdrawalApproved', 'VisitWithdrawalRejected', 'VisitWithdrawn'].includes(event.type))
      recipients.push({ id: event.sitterId, role: 'PET_SITTER', to: ['VisitWithdrawalApproved', 'VisitWithdrawn'].includes(event.type) ? '/sitter/invitations' : '/sitter/visits/' + String(event.visitId) });
    if (!reassignedWithdrawal && (withdrawalEvents.has(event.type) || event.type === 'VisitWithdrawn') && booking?.customerId)
      recipients.push({ id: String(booking.customerId), role: 'CUSTOMER', to: customerVisitLink });
    if (event.type === 'OfferCreated' || event.type === 'CustomerScheduleConfirmed') recipients.push({ id: event.sitterId, role: 'PET_SITTER',
      to: /^[a-f0-9]{24}$/.test(event.offerId ?? '') ? '/sitter/invitations?offerId=' + event.offerId : '/sitter/invitations' });
    if (['OfferAccepted', 'ScheduleProposed', 'VisitAssignedDirectly'].includes(event.type) && booking?.customerId) recipients.push({ id: String(booking.customerId), role: 'CUSTOMER',
      to: event.type === 'ScheduleProposed' ? '/account/schedule-proposals/' + event.detail.proposalId : customerVisitLink });
    if (event.type === 'VisitAssignedDirectly') recipients.push({ id: event.sitterId, role: 'PET_SITTER',
      to: '/sitter/visits/' + String(event.visitId) });
    if (event.type === 'VisitReassigned') {
      if (event.detail?.previousSitterId) recipients.push({ id: String(event.detail.previousSitterId), role: 'PET_SITTER', to: '/sitter/schedule' });
      if (booking?.customerId) recipients.push({ id: String(booking.customerId), role: 'CUSTOMER', to: customerVisitLink });
    }
    if (event.type === 'VisitHandoverRequired') recipients.push({ id: event.sitterId, role: 'PET_SITTER',
      to: '/sitter/visits/' + String(visit._id) + '/handover' });
    const isFixtureVisit = await hasAnyFixtureAccount(
      { db: { collection: col } },
      [visit?.customerId, booking?.customerId, visit?.sitterId, event.sitterId, event.detail?.previousSitterId],
      { session }
    );
    if (withdrawalEvents.has(event.type) || ['DispatchReviewRequired', 'VisitCompletionReviewRequired', 'VisitClosureVerificationRequired', 'VisitHandoverConfirmed', 'VisitCheckInLate'].includes(event.type)) {
      const roles = event.type === 'VisitClosureVerificationRequired' ? ['ADMIN']
        : event.type === 'VisitCheckInLate' ? ['STAFF'] : ['STAFF', 'ADMIN'];
      const staff = await col('users').find({ state: 'ACTIVE', roles: { $in: roles }, ...fixtureOperatorFilter({ fixtureOnly: isFixtureVisit }) },
        { session, projection: { _id: 1, roles: 1 }, maxTimeMS: 5000 }).toArray();
      for (const user of staff) recipients.push({ id: String(user._id), role: user.roles.includes('ADMIN') ? 'ADMIN' : 'STAFF',
        to: '/staff/dispatch?' + (['VisitHandoverConfirmed', 'VisitCheckInLate'].includes(event.type) ? 'handoverVisitId'
          : event.type === 'VisitWithdrawalRequested' ? 'withdrawalId'
          : event.type === 'DispatchReviewRequired' || withdrawalEvents.has(event.type) ? 'visitId' : 'closureId') + '=' + String(visit._id) });
    }
    const eventId = event.type === 'VisitCheckInLate'
      ? digest([event.type, event.visitId])
      : digest([event.type, event.visitId, event.offerId ?? event.detail?.proposalId ?? event.detail?.noticeKey ?? event.detail?.version]);
    const [title, defaultMessage] = messages[event.type];
    const visitStartAt = visit.startAt ? new Date(visit.startAt) : null;
    const hasValidVisitStart = Boolean(visitStartAt && Number.isFinite(visitStartAt.getTime()));
    const visitDate = hasValidVisitStart ? vietnamDayMonthYear(visitStartAt) : null;
    const visitTime = hasValidVisitStart ? assignedTime.format(visitStartAt) : null;
    const message = event.type === 'OfferCreated'
      ? await offerCreatedMessage(event, visit, booking, session)
      : event.type === 'VisitAssignedDirectly'
      ? `Bạn được giao buổi ${visit.snapshots?.serviceName ?? 'chăm sóc'} lúc ${assignedTime.format(new Date(visit.startAt))} ngày ${assignedDate.format(new Date(visit.startAt))}.`
      : event.type === 'VisitHandoverRequired' ? (lateCheckInExempt(visit)
      ? 'Buổi được giao khi còn chưa đầy 1 giờ. Hãy xác nhận ngay, trước khi check-in.'
      : `Hãy xác nhận bàn giao trước ${dayTime.format(new Date(+visit.startAt - HANDOVER_WINDOW_MS))}.`)
      : event.type === 'VisitCheckInLate' ? await lateCheckInMessage(visit, booking, session)
        : defaultMessage;
    const sendEmail = !isFixtureVisit && (
      (!automaticRejection && withdrawalEvents.has(event.type))
      || (['VisitReassigned', 'VisitHandoverRequired'].includes(event.type) && event.detail?.withdrawalApproved === true)
    );
    const fixtureRecipientIds = sendEmail
      ? await loadFixtureUserIds({ db: { collection: col } }, recipients.map(r => r.id), { session })
      : new Set();
    const seen = new Set();
    const createdAt = new Date(clock());
    for (const recipient of recipients) {
      if (automaticRejection && recipient.role !== 'PET_SITTER') continue;
      if (!recipient.id || (booking?.counterProfileHidden && recipient.role === 'CUSTOMER')) continue;
      const firstForAccount = !seen.has(recipient.id);
      seen.add(recipient.id);
      const noticeMessage = event.type === 'VisitWithdrawalRejected' && recipient.role === 'PET_SITTER'
        ? (visitDate && visitTime
          ? `Yêu cầu rút khỏi buổi ngày ${visitDate} lúc ${visitTime} đã bị từ chối.`
          : 'Yêu cầu rút khỏi buổi đã bị từ chối.')
        : event.type === 'VisitWithdrawalApproved' && recipient.role === 'PET_SITTER'
          ? (visitDate && visitTime
            ? `Yêu cầu rút khỏi buổi ngày ${visitDate} lúc ${visitTime} đã được duyệt.`
            : 'Yêu cầu rút khỏi buổi đã được duyệt.')
          : event.detail?.reassigned && event.type === 'VisitWithdrawalApproved'
            ? 'Yêu cầu rút đã được duyệt và điều phối đã giao buổi cho người chăm sóc thay thế.'
            : event.type === 'VisitWithdrawalRequested' && recipient.role === 'PET_SITTER'
              ? (visitDate && visitTime
                ? `Đã gửi yêu cầu rút khỏi buổi ngày ${visitDate} lúc ${visitTime}. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.`
                : 'Đã gửi yêu cầu rút khỏi buổi. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.')
              : event.type === 'VisitWithdrawalRejected' && recipient.role === 'CUSTOMER'
                ? 'Yêu cầu đổi người chăm sóc do người phụ trách gửi đã được xử lý. Người phụ trách buổi vẫn giữ nguyên.'
                : message;
      await col('notifications').updateOne({ _id: digest([eventId, recipient.id, recipient.role]) }, { $setOnInsert: {
        eventId, recipientId: recipient.id, role: recipient.role, eventType: event.type, title,
        message: roleMessages[event.type]?.[recipient.role] ?? (event.type === 'VisitAssignedDirectly' && recipient.role === 'CUSTOMER'
          ? defaultMessage : noticeMessage),
        channel: 'IN_APP', deepLink: recipient.to, metadata: { visitId: String(event.visitId), ...(event.offerId ? { offerId: String(event.offerId) } : {}) }, createdAt, readAt: null,
        ...(sendEmail && firstForAccount && !fixtureRecipientIds.has(String(recipient.id)) && visitEmailFields(createdAt))
      } }, { upsert: true, session });
    }
  } };
}
