import { createPublicPolicyCatalog } from '../services/public-policy-catalog.service.js';
import { createPublicPolicyController } from '../controllers/public-policy.controller.js';
import { Router } from 'express';

import { publicPolicyVersionModel } from '../models/public-policy-version.model.js';
import { systemSettingVersionModel } from '../models/system-setting-version.model.js';
import { createSystemSettingsService } from '../services/system-settings.service.js';
import { createPublicPurchasePolicy } from '../services/public-purchase-policy.service.js';

export function publicPolicyModule({ connection, config, env = {}, clock = Date.now } = {}) {
  const PolicyVersion =
    connection?.models && typeof connection.model === 'function'
      ? publicPolicyVersionModel(connection)
      : null;
  const service = createPublicPolicyCatalog({ PolicyVersion, clock });
  const router = Router();
  const settings = config && PolicyVersion && typeof connection.transaction === 'function'
    ? createSystemSettingsService({ connection, SettingVersion: systemSettingVersionModel(connection), clock })
    : null;
  const purchasePolicy = createPublicPurchasePolicy({
    settings, config, refusalLimit: env.PRODUCT_REFUSAL_LIMIT ?? process.env.PRODUCT_REFUSAL_LIMIT
  });
  const controller = createPublicPolicyController({ service, purchasePolicy });
  router.get('/legal/:slug', controller.getLegalPolicy);
  router.get('/purchase-policy', controller.getPurchasePolicy);
  router.get(
    '/public-policies',
    controller.getPublicPolicies
  );
  router.get('/public-policies/:slug/:version', controller.getPublicPolicyVersion);
  return { name: 'public-policy', mount: '/api/v1/public', router };
}
