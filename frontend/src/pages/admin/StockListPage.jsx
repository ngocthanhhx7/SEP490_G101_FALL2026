import { InventoryManagementPage } from './InventoryManagementPage.jsx';

export function StockListPage({ api, adjustmentApi = null, canAdjust = false }) {
  return <InventoryManagementPage api={api} adjustmentApi={adjustmentApi} canAdjust={canAdjust} />;
}
