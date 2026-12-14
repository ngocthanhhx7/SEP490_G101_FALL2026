import { createProjectionReader, integer, metrics, text, visitRows } from './read-projection.js';

function projectSchedule(schedule, scope) {
  const today = visitRows({ items: schedule.today }, scope, 'sitterId');
  return {
    today: today.map((visit, index) => {
      if (!['ASSIGNED', 'IN_PROGRESS'].includes(visit.state)) return visit;
      const { customerName, serviceAddress } = schedule.today[index];
      return { ...visit, customerName: text(customerName, 160) ? customerName : null,
        serviceAddress: text(serviceAddress, 500) ? serviceAddress : null };
    }),
    next: visitRows({ items: schedule.next }, scope, 'sitterId'),
    nextCount: integer(schedule.nextCount)
  };
}

export function createSitterDashboardService({ repository } = {}) {
  return createProjectionReader({ kind: 'sitter-dashboard', roles: ['PET_SITTER'], repository,
    project: (snapshot, scope) => ({
      metrics: metrics(snapshot, [['assignedVisits', 'Buổi được giao'], ['pendingOffers', 'Lời mời chờ phản hồi']]),
      items: visitRows(snapshot, scope, 'sitterId'),
      ...(snapshot.schedule && { schedule: projectSchedule(snapshot.schedule, scope) })
    }) });
}
