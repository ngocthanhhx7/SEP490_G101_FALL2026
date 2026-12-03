import { ApiError, createApiClient } from './api-client.js';

const text = value => typeof value === 'string' && value.length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const invalid = () => { throw new ApiError('INVALID_RESPONSE', 200); };
const pending = response => { if (response.pending) throw new ApiError('COMMAND_PENDING', 202); return response; };

function checkOptions(data) {
  if (!data || !Array.isArray(data.services) || !Array.isArray(data.questions) || !text(data.window?.firstDate) || !text(data.window?.lastDate)
    || (data.pickupMapEnabled !== undefined && typeof data.pickupMapEnabled !== 'boolean')
    || (data.noShowLimitExceeded !== undefined && typeof data.noShowLimitExceeded !== 'boolean')
    || (data.noShowCount !== undefined && !count(data.noShowCount))
    || (data.noShowLimit !== undefined && !count(data.noShowLimit))
    || (data.noShowWindowMonths !== undefined && !count(data.noShowWindowMonths))
    || data.services.some(row => !text(row?.id) || !text(row.name) || !Array.isArray(row.species) || typeof row.bookable !== 'boolean')) invalid();
  return data;
}
function checkQuote(data) {
  if (!data || !Array.isArray(data.pets) || !count(data.subtotalVnd) || !count(data.totalVnd) || !data.tier || !count(data.tier.discountVnd)
    || data.pets.some(row => !text(row?.petId) || !count(row.priceVnd) || !Array.isArray(row.lines))) invalid();
  return data;
}
function checkSlots(data) {
  if (!data || !Array.isArray(data.slots) || data.slots.some(row => !text(row?.startAt) || !text(row.time)
    || !['AVAILABLE', 'FULL', 'PET_ALREADY_BOOKED'].includes(row.state)
    || (row.state === 'PET_ALREADY_BOOKED' && row.conflictPetName !== undefined && !text(row.conflictPetName)))) invalid();
  return data;
}
function checkAppointment(data) {
  if (!data || !text(data.id) || !/^GR-\d{4,}$/u.test(data.code ?? '') || !text(data.slot?.startAt) || !text(data.slot.localDate) || !count(data.pricing?.totalVnd)) invalid();
  return data;
}
function checkAppointmentList(data) {
  if (!data || !Array.isArray(data.items) || !count(data.total) || !count(data.page) || !count(data.limit)) invalid();
  data.items.forEach(checkAppointment);
  return data;
}

// Transport of the customer shop grooming booking (`/api/v1/grooming`). The shared client keeps only the error code, but the
// booking needs the server sentence and details (pet name, new total, hotline), so each call reads them from the error
// response it already received: `serverMessage` and `details` are added to the thrown ApiError.
export function createGroomingBookingApi({ getCsrfToken = () => null, fetchImpl = (...args) => globalThis.fetch(...args) } = {}) {
  // Keep session handling on the required pet and booking requests.
  const requestCatalog = createApiClient({ fetchImpl, onUnauthorized: () => {} });
  async function call(path, options) {
    let envelope = null;
    const request = createApiClient({ getCsrfToken, fetchImpl: async (url, init) => {
      const response = await fetchImpl(url, init);
      if (!response.ok) envelope = await (response.clone ? response.clone() : response).json().catch(() => null);
      return response;
    } });
    try {
      return pending(await request(path, options));
    } catch (error) {
      if (error instanceof ApiError && envelope?.error) {
        const { code, message, ...details } = envelope.error;
        error.serverMessage = typeof message === 'string' ? message : undefined;
        error.details = details;
      }
      throw error;
    }
  }
  return {
    async options({ signal } = {}) { return checkOptions((await call('/grooming/options', { signal })).data); },
    async addresses({ signal } = {}) {
      const result = await call('/pet-care/addresses/manage', { signal });
      if (!Array.isArray(result.data)) invalid();
      const data = result.data.flatMap(address => {
        const id = address?.id ?? address?._id;
        const label = [address?.location, address?.label].find(value => typeof value === 'string' && value.trim())?.trim();
        return text(id) && text(label) && address.pointConfirmedAt ? [{ id, label, pointConfirmedAt: address.pointConfirmedAt }] : [];
      });
      return { ...result, data };
    },
    async pickupQuote(body, { signal } = {}) {
      const data = (await call('/grooming/pickup-quotes', { method: 'POST', body, signal })).data;
      if (typeof data?.allowed !== 'boolean') invalid();
      return data;
    },
    async pets({ signal } = {}) {
      const [{ data }, catalog] = await Promise.all([
        call('/pet-care/pets', { signal }),
        requestCatalog('/pet-care/catalog', { signal }).catch(() => null)
      ]);
      if (!Array.isArray(data) || data.some(row => !text(row?.id ?? row?._id) || !text(row.name) || !['DOG', 'CAT'].includes(row.species))) invalid();
      const breeds = !catalog?.pending && Array.isArray(catalog?.data?.breeds) ? catalog.data.breeds : [];
      return data.map(row => {
        const breed = breeds.find(entry => text(entry?.code) && entry.code === row.breedCode &&
          (entry.species === undefined || entry.species === row.species) && typeof entry.name === 'string' && entry.name.trim());
        return { ...row, id: row.id ?? row._id, ...(breed ? { breedName: breed.name.trim() } : {}) };
      });
    },
    async slots(body, { signal } = {}) { return checkSlots((await call('/grooming/slots', { method: 'POST', body, signal })).data); },
    async quote(body, { signal } = {}) { return checkQuote((await call('/grooming/quotes', { method: 'POST', body, signal })).data); },
    async book(body, idempotencyKey) { return checkAppointment((await call('/grooming/appointments', { method: 'POST', body, idempotencyKey })).data); },
    async listAppointments({ upcoming, status, page, limit, signal } = {}) {
      const pairs = [];
      if (upcoming !== undefined) pairs.push(`upcoming=${encodeURIComponent(String(Boolean(upcoming)))}`);
      if (status) pairs.push(`status=${encodeURIComponent(status)}`);
      if (page !== undefined) pairs.push(`page=${encodeURIComponent(String(page))}`);
      if (limit !== undefined) pairs.push(`limit=${encodeURIComponent(String(limit))}`);
      const query = pairs.join('&');
      return checkAppointmentList((await call(`/grooming/appointments${query ? `?${query}` : ''}`, { signal })).data);
    },
    async cancelAppointment(id) {
      if (!text(id)) invalid();
      return checkAppointment((await call(`/grooming/appointments/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} })).data);
    }
  };
}
