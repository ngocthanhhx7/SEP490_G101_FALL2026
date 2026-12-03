import {
  DEFAULT_PRODUCT_PAYMENT_DEADLINE_HOURS,
  DEFAULT_PRODUCT_PICKUP_DEADLINE_HOURS,
  PRODUCT_DEMO_SHIPPING_FEE_VND
} from '../constants/product-fields.js';
import { PRODUCT_RATING_WINDOW_DAYS } from '../constants/product-rating-fields.js';
import { AppError } from '../utils/app-error.js';
import { parseRefusalLimit } from './product-sales/product-pricing-eligibility.service.js';

// Read-only operational policy (UC-09), not a published legal document or a
// separate source of pricing/eligibility decisions.
export function createPublicPurchasePolicy({ settings, config, refusalLimit }) {
  return {
    async read() {
      if (!settings || !config) {
        throw new AppError(503, 'PURCHASE_POLICY_UNAVAILABLE', 'Purchase policy unavailable');
      }
      const { days } = await settings.currentFaultyProductReportDays();
      const paymentDeadlineHours = config.paymentDeadlineHours ?? DEFAULT_PRODUCT_PAYMENT_DEADLINE_HOURS;
      const pickupDeadlineHours = config.pickupDeadlineHours ?? DEFAULT_PRODUCT_PICKUP_DEADLINE_HOURS;
      if (![days, paymentDeadlineHours, pickupDeadlineHours].every(value => Number.isSafeInteger(value) && value > 0)
        || days > 365) {
        throw new AppError(503, 'PURCHASE_POLICY_UNAVAILABLE', 'Purchase policy unavailable');
      }
      return {
        deliveryFeeVnd: PRODUCT_DEMO_SHIPPING_FEE_VND,
        paymentDeadlineHours,
        pickupDeadlineHours,
        refusalLimit: parseRefusalLimit(refusalLimit),
        faultyProductReportDays: days,
        ratingWindowDays: PRODUCT_RATING_WINDOW_DAYS
      };
    }
  };
}
