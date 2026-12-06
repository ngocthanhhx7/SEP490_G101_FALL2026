import { RoleOverviewDashboard } from '../dashboards/RoleOverviewDashboard.jsx';
import { staffDashboardApi } from '../../services/staff-dashboard-api.js';

export function StaffDashboardPage({ api = staffDashboardApi }) {
  return <RoleOverviewDashboard api={api} kind="staff" />;
}
