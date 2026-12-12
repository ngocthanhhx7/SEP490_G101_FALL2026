import { it, expect, jest } from '@jest/globals';
import { createBookingChangeController } from '../../src/controllers/booking-change.controller.js';
import { createFinanceSourceController } from '../../src/controllers/finance-source.controller.js';
import { createNotificationController } from '../../src/controllers/notification.controller.js';
import { createServiceWorkflowController } from '../../src/controllers/service-workflow.controller.js';
const B='1'.repeat(24), V='2'.repeat(24), N='a'.repeat(64);
const customer={userId:'3'.repeat(24),roles:['CUSTOMER']}, sitter={userId:'4'.repeat(24),roles:['PET_SITTER']}, admin={userId:'5'.repeat(24),roles:['ADMIN']};
const key='synthetic-controller-key';
const res=()=>{const r={status:jest.fn(),json:jest.fn(),set:jest.fn(),vary:jest.fn()};r.status.mockReturnValue(r);return r;};
const body={scope:'VISIT',visitId:V,startAt:'2027-01-13T02:00:00Z'};
const req=(auth,params)=>({auth,params,body,get:()=>key});
const success={visitId:V,state:'ASSIGNED'}, pending={state:'PENDING',messageCode:'MSG53'};
const forbidden=Object.assign(new Error('Forbidden'),{status:403,code:'FORBIDDEN'});
const invalid=Object.assign(new Error('Lead time'),{status:422,code:'MSG54'});
it('BCH-CTL-02-UTCID01 forwards request and returns HTTP 201', async()=>{
  const submit=jest.fn(async()=>pending); const r=res(); await createBookingChangeController({submit}).submit(req(customer,{bookingId:B}),r);
  expect(submit).toHaveBeenCalledWith(customer,B,body,key); expect(r.status).toHaveBeenCalledWith(201); expect(r.json).toHaveBeenCalledWith(expect.objectContaining({data:pending}));
});
it('BCH-CTL-02-UTCID02 propagates business rejection',async()=>{
  const r=res(); await expect(createBookingChangeController({submit:jest.fn().mockRejectedValue(invalid)}).submit(req(customer,{bookingId:B}),r)).rejects.toBe(invalid); expect(r.json).not.toHaveBeenCalled();
});
it('EXEC-CTL-01-UTCID01 returns the assigned summary privately',async()=>{
  const readAssignedVisitSummary=jest.fn(async()=>success); const r=res(); await createFinanceSourceController({service:{readAssignedVisitSummary}}).assignedVisitSummary(req(sitter,{id:V}),r);
  expect(readAssignedVisitSummary).toHaveBeenCalledWith(sitter,V); expect(r.set).toHaveBeenCalledWith('Cache-Control','private, no-store'); expect(r.json).toHaveBeenCalledWith(expect.objectContaining({data:success}));
});
it('EXEC-CTL-01-UTCID02 propagates forbidden summary',async()=>{
  const r=res(); await expect(createFinanceSourceController({service:{readAssignedVisitSummary:jest.fn().mockRejectedValue(forbidden)}}).assignedVisitSummary(req(sitter,{id:V}),r)).rejects.toBe(forbidden); expect(r.json).not.toHaveBeenCalled();
});
it('NOT-CTL-01-UTCID01 forwards notification ID and actor',async()=>{
  const resolveIntent=jest.fn(async()=>success);const r=res();await createNotificationController({service:{resolveIntent}}).getIntent(req(sitter,{notificationId:N}),r);
  expect(resolveIntent).toHaveBeenCalledWith({actor:sitter,notificationId:N});expect(r.json).toHaveBeenCalledWith(expect.objectContaining({data:success}));
});
it('NOT-CTL-01-UTCID02 propagates notification rejection',async()=>{
  const r=res();await expect(createNotificationController({service:{resolveIntent:jest.fn().mockRejectedValue(forbidden)}}).getIntent(req(sitter,{notificationId:N}),r)).rejects.toBe(forbidden);expect(r.json).not.toHaveBeenCalled();
});
it('WF-CTL-02-UTCID01 forwards workflow draft mutation',async()=>{
  const mutate=jest.fn(async()=>success);const r=res();await createServiceWorkflowController({templates:{mutate}}).template('DRAFT')(req(admin,{id:V}),r);
  expect(mutate).toHaveBeenCalledWith(admin,V,'DRAFT',body,key);expect(r.json).toHaveBeenCalledWith(expect.objectContaining({data:success}));
});
it('WF-CTL-02-UTCID02 propagates forbidden workflow mutation',async()=>{
  const r=res();await expect(createServiceWorkflowController({templates:{mutate:jest.fn().mockRejectedValue(forbidden)}}).template('DRAFT')(req(admin,{id:V}),r)).rejects.toBe(forbidden);expect(r.json).not.toHaveBeenCalled();
});