// Only the product-detail entry point supplies a product ID. Never accept an
// arbitrary redirect URL, or reuse this source on another policy page.
export function purchasePolicyProductBack(pathname, state) {
  const id = state?.purchasePolicyProductId;
  return pathname.replace(/\/+$/, '').toLowerCase() === '/policies/purchase'
    && typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)
    ? '/products/' + id : null;
}
