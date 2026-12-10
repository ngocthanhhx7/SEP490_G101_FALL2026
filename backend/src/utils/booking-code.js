function nonEmptyCode(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 64) : null;
}

function shortHashCode(id) {
  const raw = id === null || id === undefined ? '' : String(id).trim();
  return raw ? `#${raw.slice(-8).toUpperCase()}` : null;
}

export function stripBookingCodePrefix(value) {
  return typeof value === 'string' ? value.trim().replace(/^#/u, '').trim() : '';
}

export function displayBookingCode(booking) {
  if (!booking) return null;
  return nonEmptyCode(booking.bookingCode)
    ?? nonEmptyCode(booking.code)
    ?? shortHashCode(booking._id ?? booking.id);
}

export function displayOrderCode(order) {
  if (!order) return null;
  return nonEmptyCode(order.code)
    ?? nonEmptyCode(order.orderCode)
    ?? shortHashCode(order._id ?? order.id);
}

export function mongoDisplayBookingCodeExpr(bookingPath = '$joinedBooking') {
  const explicitBookingCode = {
    $cond: [
      {
        $and: [
          { $eq: [{ $type: `${bookingPath}.bookingCode` }, 'string'] },
          { $gt: [{ $strLenCP: { $trim: { input: `${bookingPath}.bookingCode` } } }, 0] }
        ]
      },
      { $trim: { input: `${bookingPath}.bookingCode` } },
      null
    ]
  };
  const explicitCode = {
    $cond: [
      {
        $and: [
          { $eq: [{ $type: `${bookingPath}.code` }, 'string'] },
          { $gt: [{ $strLenCP: { $trim: { input: `${bookingPath}.code` } } }, 0] }
        ]
      },
      { $trim: { input: `${bookingPath}.code` } },
      null
    ]
  };
  const derivedCode = {
    $let: {
      vars: { idStr: { $ifNull: [{ $toString: `${bookingPath}._id` }, ''] } },
      in: {
        $cond: [
          { $gt: [{ $strLenCP: '$$idStr' }, 0] },
          {
            $concat: [
              '#',
              {
                $toUpper: {
                  $substrCP: [
                    '$$idStr',
                    { $max: [0, { $subtract: [{ $strLenCP: '$$idStr' }, 8] }] },
                    8
                  ]
                }
              }
            ]
          },
          null
        ]
      }
    }
  };
  return {
    $cond: [
      { $ne: [{ $ifNull: [`${bookingPath}._id`, null] }, null] },
      { $ifNull: [explicitBookingCode, { $ifNull: [explicitCode, derivedCode] }] },
      null
    ]
  };
}
