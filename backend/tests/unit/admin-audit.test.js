import { describe, expect, test } from '@jest/globals';
import { compareAuditEvents, deduplicateAuditEvents } from '../../src/services/audit/admin-audit.service.js';
import { validateAdminAuditListQuery, validateAuditEventId } from '../../src/validators/admin-audit.validator.js';

describe('admin-audit validator & ordering helpers', () => {
  test('validates filters, converts UTC+7 bounds, and rejects invalid dates or unknown params', () => {
    const parsed = validateAdminAuditListQuery({
      category: 'ACCESS_SECURITY',
      module: 'SYSTEM',
      resource: 'faulty-product-report-days',
      from: '2026-12-01',
      to: '2026-12-09',
      limit: '25',
      search: '  admin@example.com  '
    });

    expect(parsed.category).toBe('ACCESS_SECURITY');
    expect(parsed.module).toBe('SYSTEM');
    expect(parsed.resource).toBe('faulty-product-report-days');
    expect(parsed.limit).toBe(25);
    expect(parsed.search).toBe('admin@example.com');
    expect(parsed.fromAt.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(parsed.toAt.toISOString()).toBe('2026-12-09T16:59:59.999Z');

    expect(() => validateAdminAuditListQuery({ unknownKey: '1' })).toThrow('Unsupported audit log filter parameter');
    expect(() => validateAdminAuditListQuery({ from: '2026-02-31' })).toThrow('Invalid from date');
    expect(() => validateAdminAuditListQuery({ from: '2026-12-10', to: '2026-12-01' })).toThrow('Start date cannot be after end date');
    expect(() => validateAdminAuditListQuery({ limit: '51' })).toThrow('Invalid audit page limit');
    expect(() => validateAdminAuditListQuery({ role: 'SUPER_ADMIN' })).toThrow('Invalid audit role filter');
  });

  test('validates composite audit eventId format safely', () => {
    expect(validateAuditEventId('sys_setting:507f1f77bcf86cd799439011')).toEqual({
      sourceKey: 'sys_setting',
      recordId: '507f1f77bcf86cd799439011',
      eventId: 'sys_setting:507f1f77bcf86cd799439011'
    });
    expect(() => validateAuditEventId('unknown_src:123')).toThrow('Audit event not found');
    expect(() => validateAuditEventId('bad-id')).toThrow('Audit event not found');
  });

  test('deduplicates events by eventId and dedupKey and sorts deterministically by occurredAt DESC then eventId DESC', () => {
    const events = [
      { eventId: 'a:1', dedupKey: 'catalog:100', occurredAt: '2026-12-09T10:00:00.000Z' },
      { eventId: 'b:2', dedupKey: 'catalog:100', occurredAt: '2026-12-09T10:00:00.000Z' },
      { eventId: 'c:1', dedupKey: null, occurredAt: '2026-12-09T10:00:00.000Z' },
      { eventId: 'a:1', dedupKey: 'catalog:100', occurredAt: '2026-12-09T10:00:00.000Z' },
      { eventId: 'd:1', dedupKey: null, occurredAt: '2026-12-09T10:05:00.000Z' }
    ];

    const deduped = deduplicateAuditEvents(events).sort(compareAuditEvents);
    expect(deduped.map(item => item.eventId)).toEqual(['d:1', 'c:1', 'a:1']);
  });
});
