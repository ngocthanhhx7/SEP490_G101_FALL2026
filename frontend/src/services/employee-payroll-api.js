import { ApiError } from './api-client.js';

export function createEmployeePayrollApi(request) {
  const query = values => {
    const params = new globalThis.URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null) params.set(key, value);
    return params.size ? `?${params}` : '';
  };
  const get = async (path, signal) => (await request(`/payroll${path}`, { signal })).data;
  const post = async (path, body, idempotencyKey) => (await request(`/payroll${path}`, { method: 'POST', body, idempotencyKey })).data;
  const decide = async (path, id, body, key, status) => {
    const result = await request(`/payroll${path}`, {method:'POST',body,idempotencyKey:key});
    if (result.pending || result.data?.id !== id || result.data.version !== body.expectedVersion + 1 || result.data.status !== status)
      throw new ApiError('INVALID_RESPONSE');
    return result.data;
  };
  return Object.freeze({
    overview: ({signal}={})=>get('/overview',signal),
    own: ({ signal, advanceCursor, statementCursor, adjustmentCursor, limit } = {}) => get('/me' + query({ advanceCursor, statementCursor, adjustmentCursor, limit }), signal),
    employees: ({ signal } = {}) => get('/employees', signal),
    advanceBalances: ({ signal, employeeId, month }) => get('/advances/balances' + query({ employeeId, month }), signal),
    adjustments: ({ signal, cursor, limit, employeeId, month, status } = {}) => get('/adjustments' + query({ cursor, limit, employeeId, month, status }), signal),
    submitAdjustment: async (body, key) => {
      const result = await request('/payroll/adjustments', { method: 'POST', body, idempotencyKey: key });
      const data = result.data;
      if (result.pending || !/^[a-f0-9]{24}$/i.test(data?.id ?? '') || data.status !== 'SUBMITTED' ||
        data.version !== 0 || data.statementId !== body.statementId || data.amountVnd !== body.amountVnd || data.direction !== body.direction)
        throw new ApiError('INVALID_RESPONSE');
      return data;
    },
    adjustmentDecision: (id, body, key) => decide(`/adjustments/${encodeURIComponent(id)}/decisions`,id,body,key,({APPROVE:'APPROVED',REJECT:'REJECTED',RECORD_PAYMENT:'PAID',RECONCILE:'RECONCILED'})[body.action]),
    advances: ({ signal, cursor, view, limit, employeeId, month, status } = {}) => get('/advances' + query({ cursor, view, limit, employeeId, month, status }), signal),
    statements: ({ signal, cursor, limit, employeeId, month, status } = {}) => get('/statements' + query({ cursor, limit, employeeId, month, status }), signal),
    submit: async (body, key) => {
      const result = await request('/payroll/advances', { method: 'POST', body, idempotencyKey: key });
      const data = result.data;
      if (result.pending || !/^[a-f0-9]{24}$/i.test(data?.id ?? '') ||
        data.status !== 'SUBMITTED' || data.version !== 0 || data.amountVnd !== body.amountVnd ||
        data.settlementPeriod !== body.settlementPeriod || data.consentAccepted !== true ||
        typeof data.settlementConsentReference !== 'string' || !data.settlementConsentReference.trim())
        throw new ApiError('INVALID_RESPONSE');
      return data;
    },
    listContracts: async ({ signal, tab, search, employmentType, page, userId } = {}) => {
      const result = await request('/payroll/contracts' + query({ tab, search, employmentType, page, userId }), { signal });
      const data = result.data;
      if (result.pending || !Array.isArray(data?.items) || data.pageSize !== 20 || data.items.length > data.pageSize ||
        !Number.isSafeInteger(data.page) || data.page < 1 || !Number.isFinite(Date.parse(data.asOf)) ||
        !['active', 'ended', 'all'].every(key => Number.isSafeInteger(data.counts?.[key]) && data.counts[key] >= 0))
        throw new ApiError('INVALID_RESPONSE');
      return data;
    },
    contract: async (body, key) => {
      const result = await request('/payroll/contracts', { method: 'POST', body, idempotencyKey: key });
      if (result.pending || !/^[a-f0-9]{24}$/i.test(result.data?.id ?? '') || result.data?.version !== body.expectedVersion + 1)
        throw new ApiError('INVALID_RESPONSE');
      return result.data;
    },
    prepare: async (body, key) => {
      const result = await request('/payroll/statements', { method: 'POST', body, idempotencyKey: key });
      if (result.pending || !/^[a-f0-9]{24}$/i.test(result.data?.id ?? '') || result.data?.status !== 'PREPARED' || result.data.version !== 0)
        throw new ApiError('INVALID_RESPONSE');
      return result.data;
    },
    advanceDecision: (id, body, key) => decide(`/advances/${encodeURIComponent(id)}/decisions`,id,body,key,({APPROVE:'APPROVED',REJECT:'REJECTED',WITHDRAW:'WITHDRAWN',RECORD_PAYMENT:'PAID'})[body.action]),
    statementDecision: (id, body, key) => decide(`/statements/${encodeURIComponent(id)}/decisions`,id,body,key,({APPROVE:'APPROVED',REJECT:'VOIDED',VOID_UNPAID:'VOIDED',RECORD_PAYMENT:'PAID'})[body.action])
  });
}
