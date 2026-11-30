import { AppError } from './app-error.js';

/**
 * Maps MongoDB write errors for versioned system settings into domain errors.
 * Distinguishes unique effectiveAt collisions from stale expectedVersion writes
 * and surfaces native validator enum mismatches as 503 storage-not-ready.
 */
export function mapSystemSettingWriteError(error, {
  effectiveTimeMessage = 'A setting version already exists for this effective time',
  versionConflictMessage = 'System setting changed before this update was applied',
  storageNotReadyMessage = 'System setting storage validator is not ready for this action'
} = {}) {
  const code = error?.code ?? error?.cause?.code;
  if (code === 11000) {
    const isEffectiveTime = Boolean(error?.keyPattern?.effectiveAt)
      || error?.keyValue?.effectiveAt !== undefined
      || /effectiveAt/i.test(String(error?.message ?? ''));
    if (isEffectiveTime) {
      throw new AppError(409, 'VERSION_CONFLICT', effectiveTimeMessage, {
        reasonCode: 'EFFECTIVE_TIME_CONFLICT'
      });
    }
    throw new AppError(409, 'VERSION_CONFLICT', versionConflictMessage, {
      reasonCode: 'STALE_VERSION'
    });
  }
  if (code === 121) {
    throw new AppError(503, 'SYSTEM_SETTING_STORAGE_NOT_READY', storageNotReadyMessage);
  }
  throw error;
}
