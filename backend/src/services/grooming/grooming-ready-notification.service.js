import { GROOMING_FINISHED_PET_STATUSES } from '../../constants/grooming.js';
import { digest } from '../../validators/pet-care.validator.js';

const FINISHED_STATUSES = new Set(GROOMING_FINISHED_PET_STATUSES);

// Shared UC-60/UC-91 notification; stable identity prevents duplicate pickup notices.
export async function maybeNotifyCustomerAllFinished(connection, doc, finishedIndex, at, session) {
  const allFinished = (doc.pets ?? []).every((pet, idx) =>
    idx === finishedIndex ? true : FINISHED_STATUSES.has(pet.status)
  );
  if (!allFinished || !doc.customerId) return { allFinished, customerNotified: false };
  const appointmentId = String(doc._id);
  const recipientId = String(doc.customerId);
  const eventId = `grooming-ready-for-pickup:${appointmentId}`;
  const message = doc.pickup
    ? `Lịch spa ${doc.code} đã hoàn tất cho tất cả thú cưng. Cửa hàng sẽ liên hệ đưa bé về nhà.`
    : `Lịch spa ${doc.code} đã hoàn tất cho tất cả thú cưng. Vui lòng đến cửa hàng đón bé.`;
  const result = await connection.db.collection('notifications').updateOne(
    { _id: digest([eventId, recipientId, 'CUSTOMER']) },
    {
      $setOnInsert: {
        eventId,
        eventType: 'GroomingReadyForPickup',
        recipientId,
        role: 'CUSTOMER',
        title: 'Thú cưng đã sẵn sàng đón',
        message,
        channel: 'IN_APP',
        deepLink: '/account/bookings',
        metadata: { appointmentId, code: doc.code },
        createdAt: at,
        readAt: null
      }
    },
    { session, upsert: true }
  );
  return { allFinished: true, customerNotified: result.upsertedCount > 0 };
}

