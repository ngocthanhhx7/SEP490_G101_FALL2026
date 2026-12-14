import { SitterSchedule } from './SitterSchedule.jsx';
import { OperationalDashboard } from '../dashboards/OperationalDashboard.jsx';
import { sitterDashboardApi } from '../../services/sitter-dashboard-api.js';
import { SitterShopShiftBanner } from './SitterShopShiftBanner.jsx';

export function SitterDashboardPage({ api = sitterDashboardApi, groomingApi = null }) {
  return <>
    <SitterShopShiftBanner api={groomingApi} />
    <OperationalDashboard api={api} kind="sitter" Schedule={SitterSchedule} />
  </>;
}
