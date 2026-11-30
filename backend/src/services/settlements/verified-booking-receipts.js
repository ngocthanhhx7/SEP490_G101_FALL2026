// A counter basket has one payment row, indexed by its first booking. Expose
// each booking's own allocation to the existing dispatch and refund policies.
const verifiedQuery = booking => ({ bookingId: booking.counterPaymentBookingId ?? booking._id, state: 'VERIFIED' });

function receiptForBooking(receipt, booking) {
  if (!receipt || !booking.counterPaymentBookingId) return receipt;
  if (receipt.counterReceiptId !== booking.counterCheckoutId) return null;
  const allocation = receipt.bookingAllocations?.find(row => row.bookingId.equals(booking._id));
  return allocation ? { ...receipt, bookingId: booking._id,
    receiptMoney: { ...receipt.receiptMoney, amountVnd: allocation.amountVnd } } : null;
}

export async function readVerifiedBookingReceipt(payments, booking, options) {
  return receiptForBooking(await payments.findOne(verifiedQuery(booking), options), booking);
}

export async function readVerifiedBookingReceipts(payments, booking, options) {
  const rows = await payments.find(verifiedQuery(booking), options).limit(2).toArray();
  return rows.map(receipt => receiptForBooking(receipt, booking)).filter(Boolean);
}
