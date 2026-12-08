import { createProjectionReader, integer, metrics, openOverThreeDaysRows, signedInteger, visitRows } from './read-projection.js';

function projectAdminOverview(snapshot) {
  if (!snapshot.overview) return {};
  const source = snapshot.overview;
  return {
    overview: {
      visitsToday: integer(source.visitsToday),
      shopAppointmentsToday: integer(source.shopAppointmentsToday),
      unassignedVisits: integer(source.unassignedVisits),
      openIncidents: integer(source.openIncidents),
      openComplaints: integer(source.openComplaints),
      openIncidentsOver3Days: integer(source.openIncidentsOver3Days),
      openComplaintsOver3Days: integer(source.openComplaintsOver3Days),
      serviceRevenueMonthVnd: signedInteger(source.serviceRevenueMonthVnd),
      productSalesMonthVnd: integer(source.productSalesMonthVnd),
      productSalesMonthUnits: integer(source.productSalesMonthUnits)
    },
    openOverThreeDays: openOverThreeDaysRows(snapshot.openOverThreeDays ?? [])
  };
}

export function createAdminDashboardService({ repository } = {}) {
  return createProjectionReader({
    kind: 'admin-dashboard',
    roles: ['ADMIN'],
    repository,
    project: (snapshot, scope) => ({
      metrics: metrics(snapshot, [['pendingApplications', 'Hồ sơ chờ duyệt'], ['needsAction', 'Cần xử lý']]),
      items: visitRows(snapshot, scope, undefined),
      ...projectAdminOverview(snapshot)
    })
  });
}
