import { RoleOverviewDashboard } from '../dashboards/RoleOverviewDashboard.jsx';
import { adminDashboardApi } from '../../services/admin-dashboard-api.js';

export function AdminDashboardPage({ api = adminDashboardApi }) {
  return <RoleOverviewDashboard api={api} kind="admin" />;
}
