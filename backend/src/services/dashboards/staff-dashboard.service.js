import { createProjectionReader, integer, metrics, openOverThreeDaysRows, visitRows } from './read-projection.js';

function projectStaffOverview(snapshot) {
  if (!snapshot.overview) return {};
  const source = snapshot.overview;
  return {
    overview: {
      visitsToday: integer(source.visitsToday),
      shopAppointmentsToday: integer(source.shopAppointmentsToday),
      needsAction: integer(source.needsAction),
      lateVisits: integer(source.lateVisits),
      openIncidents: integer(source.openIncidents),
      openComplaints: integer(source.openComplaints),
      openIncidentsOver3Days: integer(source.openIncidentsOver3Days),
      openComplaintsOver3Days: integer(source.openComplaintsOver3Days)
    },
    openOverThreeDays: openOverThreeDaysRows(snapshot.openOverThreeDays ?? [])
  };
}

export function createStaffDashboardService({ repository } = {}) {
  return createProjectionReader({
    kind: 'staff-dashboard',
    roles: ['STAFF'],
    repository,
    project: (snapshot, scope) => ({
      metrics: metrics(snapshot, [['unassignedVisits', 'Buổi chưa phân công'], ['openCases', 'Trường hợp đang mở']]),
      items: visitRows(snapshot, scope, undefined),
      ...projectStaffOverview(snapshot)
    })
  });
}
