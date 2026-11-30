// A counter basket has one payment row, indexed by its first booking. Expose
// each booking's own allocation to the existing dispatch and refund policies.
export async function readVerifiedBookingReceipts(payments, booking, options) {
  const rows = await payments.find({
    bookingId: booking.counterPaymentBookingId ?? booking._id, state: 'VERIFIED'
  }, options).limit(2).toArray();
  if (!booking.counterPaymentBookingId) return rows;
  return rows.flatMap(receipt => {
    if (receipt.counterReceiptId !== booking.counterCheckoutId) return [];
    const allocation = receipt.bookingAllocations?.find(row => row.bookingId.equals(booking._id));
    return allocation ? [{ ...receipt, bookingId: booking._id,
      receiptMoney: { ...receipt.receiptMoney, amountVnd: allocation.amountVnd } }] : [];
  });
}
