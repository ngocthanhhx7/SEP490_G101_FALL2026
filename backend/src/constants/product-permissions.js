// Product sales permissions follow the R3 Permission Matrix.
export const PRODUCT_PERMISSIONS = Object.freeze({
  // Prepare, hand to the carrier, delivery status, returns, hand over at the shop, view all orders.
  HANDLE_ORDERS: Object.freeze(['ADMIN', 'SALE_STAFF']),
  CANCEL_ONLINE_ORDERS: Object.freeze(['ADMIN']),
  VIEW_SALE_STAFF_DASHBOARD: Object.freeze(['SALE_STAFF']),
  // Create and edit products, show or hide them on the public Products page. Never Sale Staff.
  MANAGE_PRODUCTS: Object.freeze(['ADMIN']),
  // Add, edit, stop and resume working with suppliers. Admin only.
  MANAGE_SUPPLIERS: Object.freeze(['ADMIN']),
  // Sales staff can sell and receive stock, without catalog or adjustment administration.
  SELL_AT_COUNTER: Object.freeze(['ADMIN', 'SALE_STAFF']),
  RECORD_GOODS_RECEIPTS: Object.freeze(['ADMIN', 'SALE_STAFF']),
  VIEW_STOCK: Object.freeze(['ADMIN', 'SALE_STAFF']),
  ADJUST_STOCK: Object.freeze(['ADMIN']),
  HANDLE_FAULTY_CLAIMS: Object.freeze(['ADMIN', 'SALE_STAFF']),
  PROCESS_FAULTY_CLAIMS: Object.freeze(['SALE_STAFF']),
  DECIDE_FAULTY_CLAIMS: Object.freeze(['ADMIN']),
  // View all product ratings (including hidden), hide with reason, and show again. Admin only (R3 UC-98).
  MODERATE_PRODUCT_RATINGS: Object.freeze(['ADMIN']),
  // Read-only product ratings quality view for Sale Staff & Admin.
  VIEW_PRODUCT_RATINGS: Object.freeze(['ADMIN', 'SALE_STAFF'])
});
