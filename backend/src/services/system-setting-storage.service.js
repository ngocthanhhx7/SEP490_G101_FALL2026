import { isDeepStrictEqual } from 'node:util';
import { CATALOG_VERSION_AUDITS, catalogProvenanceValidator } from '../models/catalog-change-provenance.model.js';

const COLLECTION = 'systemsettingversions';
const BUDGET = { maxTimeMS: 5000, timeoutMS: 5000 };

/**
 * Inspects the native MongoDB validator on systemsettingversions against
 * the current system-setting provenance contract without mutating anything.
 */
export async function inspectSystemSettingValidator(db) {
  const definition = CATALOG_VERSION_AUDITS.find(entry => entry.type === 'system-setting');
  const targetActions = [...definition.actions];
  const targetValidator = catalogProvenanceValidator('system-setting', true);
  const info = await db.listCollections({ name: COLLECTION }, BUDGET).next();

  if (!info || info.type !== 'collection') {
    return {
      collection: COLLECTION,
      state: 'COLLECTION_MISSING',
      missingActions: targetActions,
      extraActions: [],
      actualValidator: null,
      targetValidator
    };
  }

  const options = info.options ?? {};
  const actualValidator = options.validator ?? null;
  const validationLevel = options.validationLevel ?? 'strict';
  const validationAction = options.validationAction ?? 'error';

  if (!actualValidator || Object.keys(actualValidator).length === 0) {
    return {
      collection: COLLECTION,
      state: 'NO_VALIDATOR',
      missingActions: targetActions,
      extraActions: [],
      actualValidator: null,
      targetValidator
    };
  }

  if (
    isDeepStrictEqual(actualValidator, targetValidator)
    && validationLevel === 'strict'
    && validationAction === 'error'
  ) {
    return {
      collection: COLLECTION,
      state: 'READY',
      missingActions: [],
      extraActions: [],
      actualValidator,
      targetValidator
    };
  }

  const actualActions = actualValidator?.$jsonSchema?.properties?.changeAudit?.properties?.action?.enum;
  const validActionArray = Array.isArray(actualActions) && actualActions.every(item => typeof item === 'string');
  const missingActions = validActionArray
    ? targetActions.filter(action => !actualActions.includes(action))
    : targetActions;
  const extraActions = validActionArray
    ? actualActions.filter(action => !targetActions.includes(action))
    : [];

  if (validationLevel === 'strict' && validationAction === 'error' && validActionArray) {
    const normalized = JSON.parse(JSON.stringify(actualValidator));
    normalized.$jsonSchema.properties.changeAudit.properties.action.enum = [...targetActions];
    if (isDeepStrictEqual(normalized, targetValidator) && extraActions.length === 0 && missingActions.length > 0) {
      return {
        collection: COLLECTION,
        state: 'UPGRADE_REQUIRED',
        missingActions,
        extraActions: [],
        actualValidator,
        targetValidator
      };
    }
  }

  return {
    collection: COLLECTION,
    state: 'INCOMPATIBLE_VALIDATOR',
    missingActions,
    extraActions,
    actualValidator,
    targetValidator
  };
}

/**
 * Additively expands systemsettingversions changeAudit.action.enum when and only when
 * the existing validator is an exact strict/error subset of the approved contract.
 */
export async function upgradeSystemSettingValidator({ db, apply = false } = {}) {
  const before = await inspectSystemSettingValidator(db);
  if (!apply) {
    return { apply: false, changed: false, ...before };
  }
  if (before.state === 'READY') {
    return { apply: true, changed: false, ...before };
  }
  if (before.state !== 'UPGRADE_REQUIRED') {
    throw new Error(`SYSTEM_SETTING_VALIDATOR_${before.state}`);
  }

  await db.command({
    collMod: COLLECTION,
    validator: before.targetValidator,
    validationLevel: 'strict',
    validationAction: 'error'
  }, { timeoutMS: BUDGET.timeoutMS });

  const after = await inspectSystemSettingValidator(db);
  if (after.state !== 'READY') {
    throw new Error('SYSTEM_SETTING_VALIDATOR_VERIFY_FAILED');
  }
  return {
    apply: true,
    changed: true,
    beforeMissingActions: before.missingActions,
    ...after
  };
}
