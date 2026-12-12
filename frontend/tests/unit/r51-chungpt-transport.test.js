import { it } from '@jest/globals';
import { createEmployeeSchedulingApi } from '../../src/services/employee-scheduling-api.js';
import { createServiceWorkflowApi } from '../../src/services/service-workflow-api.js';
import { createBookingChangeApi } from '../../src/services/booking-change-api.js';
const V='1'.repeat(24), B='2'.repeat(24), C='3'.repeat(24);
const response={data:{id:V,state:'PENDING'},status:200};
const err={status:403,code:'FORBIDDEN'};
const body={expectedVersion:0,taskKey:'food:pet',status:'COMPLETED'};
const key='synthetic-transport-key';
it('FE-EMP-02-UTCID01 requests the selected offer',async()=>{
  const request=jest.fn(async()=>response);await expect(createEmployeeSchedulingApi(request).offer(V)).resolves.toBe(response);expect(request).toHaveBeenCalledWith('/employee-scheduling/offers/'+V,{signal:undefined});
});
it('FE-EMP-02-UTCID02 propagates offer rejection',async()=>await expect(createEmployeeSchedulingApi(jest.fn().mockRejectedValue(err)).offer(V)).rejects.toBe(err));
it('FE-WF-03-UTCID01 requests selected workflow',async()=>{
  const result={data:{visitId:V},status:200};const request=jest.fn(async()=>result);await expect(createServiceWorkflowApi(request).visit(V)).resolves.toBe(result);expect(request).toHaveBeenCalledWith('/visits/'+V+'/workflow',{});
});
it('FE-WF-03-UTCID02 propagates workflow rejection',async()=>await expect(createServiceWorkflowApi(jest.fn().mockRejectedValue(err)).visit(V)).rejects.toBe(err));
it('FE-WF-04-UTCID01 patches task with body and idempotency key',async()=>{
  const result={data:{visitId:V,version:1},status:200};const request=jest.fn(async()=>result);await expect(createServiceWorkflowApi(request).saveTask(V,body,key)).resolves.toBe(result);expect(request).toHaveBeenCalledWith('/visits/'+V+'/workflow/tasks',{method:'PATCH',body,idempotencyKey:key});
});
it('FE-WF-04-UTCID02 propagates task rejection',async()=>await expect(createServiceWorkflowApi(jest.fn().mockRejectedValue(err)).saveTask(V,body,key)).rejects.toBe(err));
const changeBody={scope:'VISIT',visitId:V,startAt:'2027-01-13T02:00:00Z'};
it('FE-BCH-02-UTCID01 sends POST and returns pending request',async()=>{
  const data={id:C,bookingId:B,state:'PENDING',messageCode:'MSG53'};const previous=globalThis.fetch;
  globalThis.fetch=jest.fn(async()=>({status:201,ok:true,json:async()=>({data,meta:{schemaVersion:1}})}));
  try {await expect(createBookingChangeApi({getCsrfToken:()=> 'synthetic-csrf'}).submit(B,changeBody,key)).resolves.toMatchObject({data,status:201});expect(globalThis.fetch.mock.calls[0][0]).toContain('/api/v1/bookings/'+B+'/change-requests');expect(globalThis.fetch.mock.calls[0][1].method).toBe('POST');}finally{globalThis.fetch=previous;}
});
it('FE-BCH-02-UTCID02 propagates MSG54 validation error',async()=>{
  const previous=globalThis.fetch;globalThis.fetch=jest.fn(async()=>({status:422,ok:false,json:async()=>({error:{code:'MSG54'},meta:{schemaVersion:1}})}));
  try {await expect(createBookingChangeApi({getCsrfToken:()=> 'synthetic-csrf'}).submit(B,changeBody,key)).rejects.toMatchObject({status:422,code:'MSG54'});}finally{globalThis.fetch=previous;}
});