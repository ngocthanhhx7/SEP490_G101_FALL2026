// Demo eligibility sentinels can share this collection without being submitted applications.
// The Admin directory and reference backfill only include records they can render.
export const APPLICATION_DIRECTORY_SCOPE = {
  displayName: { $type: 'string' },
  contactChannel: { $in: ['EMAIL', 'PHONE'] },
  contactCiphertext: { $type: 'string' },
  requestedServices: { $type: 'array' },
  workAreas: { $type: 'array' },
  createdAt: { $type: 'date' },
  updatedAt: { $type: 'date' }
};
