export async function readProductOrderRefundTotals(connection, orderId, session) {
  const [complaints] = await connection.db.collection('cases').aggregate([
    { $match: { orderId, kind: 'COMPLAINT' } },
    { $group: { _id: null, amountVnd: { $sum: '$moneyDecision.amountVnd' } } }
  ], { session, maxTimeMS: 5000 }).toArray();
  const [faultyClaims] = await connection.db.collection('faultyproductclaims').aggregate([
    { $match: { orderId, status: 'REFUND_APPROVED' } },
    { $group: { _id: null, amountVnd: { $sum: '$refundAmountVnd' } } }
  ], { session, maxTimeMS: 5000 }).toArray();
  return { complaintVnd: complaints?.amountVnd ?? 0, faultyVnd: faultyClaims?.amountVnd ?? 0 };
}
