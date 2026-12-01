export function createCounterProfileCorrectionApi(request, receiptId) {
  const url = '/counter-bookings/profile-corrections/' + encodeURIComponent(receiptId);
  return {
    read: async ({ signal } = {}) => (await request(url, { signal })).data,
    correct: async reason => (await request(url, { method: 'POST', body: { reason } })).data,
    propose: async body => (await request(url + '/proposals', { method: 'POST', body })).data,
    decide: async body => (await request(url + '/decisions', { method: 'POST', body })).data
  };
}
