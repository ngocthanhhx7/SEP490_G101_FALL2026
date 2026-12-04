import { ApiError, createApiClient } from './api-client.js';

const milestoneKeys = ['ASSIGNED', 'ARRIVED', 'IN_PROGRESS', 'FINISHED', 'REPORT_READY'];
const progressKeys = ['ASSIGNED', 'IN_PROGRESS', 'FINISHED', 'REPORT_READY'];
const validId = (value) => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const validDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const validSteps = (steps, keys) =>
  Array.isArray(steps) &&
  steps.length === keys.length &&
  steps.every(
    (step, index) =>
      step?.key === keys[index] && typeof step.reached === 'boolean' && (step.at === null || validDate(step.at))
  );
const validCareUpdates = (value) =>
  value === null ||
  value === undefined ||
  (Array.isArray(value) &&
    value.every(
      (task) =>
        typeof task?.taskKey === 'string' &&
        typeof task.title === 'string' &&
        typeof task.status === 'string' &&
        (task.petName === null || typeof task.petName === 'string') &&
        validDate(task.at) &&
        Array.isArray(task.photos) &&
        task.photos.every(
          (photo) =>
            typeof photo?.mediaId === 'string' &&
            /^[0-9a-f]{64}$/u.test(photo.mediaId) &&
            typeof photo.label === 'string'
        )
    ));
const validEvidence = (value) =>
  value === undefined ||
  (Array.isArray(value) &&
    value.every(
      (item) =>
        ['CHECK_IN', 'CHECK_OUT'].includes(item?.kind) &&
        typeof item?.mediaId === 'string' &&
        /^[0-9a-f]{64}$/iu.test(item.mediaId)
    ));
const validCareSummary = (value) =>
  value === undefined ||
  value === null ||
  (typeof value === 'object' &&
    Number.isInteger(value.totalVisibleTasks) &&
    Array.isArray(value.tasks) &&
    value.tasks.every(
      (task) =>
        typeof task?.taskKey === 'string' &&
        typeof task.title === 'string' &&
        typeof task.status === 'string' &&
        (task.at === null || validDate(task.at)) &&
        Array.isArray(task.fields) &&
        Array.isArray(task.photos)
    ));

export function createVisitTrackerApi(request = createApiClient()) {
  return async (bookingId, visitId, { signal } = {}) => {
    if (![bookingId, visitId].every(validId)) throw new ApiError('RESOURCE_NOT_FOUND', 404);
    const path = '/bookings/' + bookingId + '/visits/' + visitId + '/tracker';
    const { data, status } = await request(path, { signal });
    if (
      status !== 200 ||
      data?.booking?.id !== bookingId.toLowerCase() ||
      data.visit?.id !== visitId.toLowerCase() ||
      !validDate(data.asOf) ||
      typeof data.visit.status !== 'string' ||
      typeof data.visit.showProgress !== 'boolean' ||
      ![data.visit.startAt, data.visit.endAt].every((value) => value === null || validDate(value)) ||
      !Array.isArray(data.visit.pets) ||
      !validSteps(data.milestones, milestoneKeys) ||
      (data.progress !== undefined && !validSteps(data.progress, progressKeys)) ||
      !Array.isArray(data.updates) ||
      !data.updates.every((row) => milestoneKeys.includes(row?.key) && validDate(row.at)) ||
      !validCareUpdates(data.careUpdates) ||
      !validEvidence(data.evidence) ||
      (data.customerNote !== undefined && data.customerNote !== null && typeof data.customerNote !== 'string') ||
      !validCareSummary(data.careSummary) ||
      (data.sitter?.profile?.recentRatings !== undefined &&
        (!Array.isArray(data.sitter.profile.recentRatings) || data.sitter.profile.recentRatings.length > 10 ||
          !data.sitter.profile.recentRatings.every(row => Number.isInteger(row?.rating) && row.rating >= 1 && row.rating <= 5 &&
            validDate(row.createdAt) && typeof row.comment === 'string'))) ||
      (data.actions?.travel !== undefined && typeof data.actions.travel !== 'boolean') ||
      typeof data.actions?.careReport !== 'boolean'
    ) {
      throw new ApiError('INVALID_RESPONSE', status);
    }
    if (data.progress !== undefined) return data;

    const [assignment, arrival, , completion, report] = data.milestones;
    const visit = data.visit.status === 'ARRIVED' ? { ...data.visit, status: 'IN_PROGRESS' } : data.visit;
    return { ...data, visit, progress: [assignment, { ...arrival, key: 'IN_PROGRESS' }, completion, report] };
  };
}
