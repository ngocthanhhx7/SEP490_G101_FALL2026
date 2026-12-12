import { it, expect } from '@jest/globals';
import { createServiceWorkflowService } from '../../src/services/care/service-workflow.service.js';
import { createVisitWorkflowService } from '../../src/services/care/visit-workflow.service.js';
import { workflowHash } from '../../src/services/care/workflow-snapshot.service.js';
import { digest } from '../../src/validators/pet-care.validator.js';
const V='1'.repeat(24),B='2'.repeat(24),P='3'.repeat(24),S='4'.repeat(24),U='5'.repeat(24),SV='6'.repeat(24);
const sitter={userId:S,state:'ACTIVE',roles:['PET_SITTER']}, customer={userId:U,state:'ACTIVE',roles:['CUSTOMER']}, admin={userId:SV,state:'ACTIVE',roles:['ADMIN']};
const T=Date.parse('2027-01-10T02:00:00Z');
const def={title:'Sample checklist',steps:[{stepId:'food',title:'Feeding',instructions:'Follow confirmed instructions',phase:'EXECUTION',scope:'PER_PET',inputType:'CONFIRMATION',required:true,canSkip:true,safetyCritical:false,customerVisible:true,photoSlots:[],species:[],locations:[],fields:[]}]};
function fixture({ack=true}={}){
  const care={notes:'Sample care instructions'};
  const visit={_id:V,bookingId:B,sitterId:S,state:'IN_PROGRESS',version:0,location:'HOME',startAt:new Date(T-1800000),endAt:new Date(T+1800000),checkInAt:new Date(T-1800000),snapshots:{care,workflow:{definition:def,hash:workflowHash(def)},pets:[{id:P,species:'DOG'}]},careAcknowledgement:{sitterId:S,version:ack?digest(care):'old'},workflowResults:[]};
  const booking={_id:B,customerId:U,visitIds:[V],state:'IN_PROGRESS'};
  const serviceRow={_id:SV,workflowDraft:def,workflowRevision:0};
  const writes=[];
  const connection={transaction:async fn=>fn({}),db:{collection(name){
    const q={sort:()=>q,limit:()=>q,toArray:async()=>[]};
    return {findOne:async filter=>name==='visits'&&String(filter._id)===V?visit:name==='bookings'&&String(filter._id)===B?booking:name==='services'&&String(filter._id)===SV?serviceRow:null,
      find:()=>q,updateOne:async(_filter,update)=>{if(name==='visits'){Object.assign(visit,update.$set);visit.version+=update.$inc.version;}writes.push(name);return{matchedCount:1};},
      insertOne:async()=>{writes.push(name);return{acknowledged:true};}};
  }}};
  const task=(actor=sitter,patch={})=>createVisitWorkflowService({connection,clock:()=>T}).task(actor,V,{expectedVersion:0,taskKey:'food:'+P,status:'COMPLETED',...patch},'synthetic-workflow-key');
  return {connection,task,visit,writes};
}
it('WF-ADMIN-01-UTCID01 reads stored draft for Admin',async()=>{const f=fixture();expect(await createServiceWorkflowService({connection:f.connection,clock:()=>T}).read(admin,SV)).toMatchObject({draft:def});});
it('WF-ADMIN-01-UTCID02 denies Customer management access',async()=>{const f=fixture();await expect(createServiceWorkflowService({connection:f.connection,clock:()=>T}).read(customer,SV)).rejects.toMatchObject({status:403});});
it('WF-VISIT-02-UTCID01 saves completed task with the assigned sitter',async()=>{const f=fixture();expect(await f.task()).toMatchObject({version:1});expect(f.visit.workflowResults[0]).toMatchObject({status:'COMPLETED',completedBy:S});});
it('WF-VISIT-02-UTCID02 saves skipped task and reason',async()=>{const f=fixture();await f.task(sitter,{status:'SKIPPED',skipReason:'Pet does not want food'});expect(f.visit.workflowResults[0]).toMatchObject({status:'SKIPPED',skipReason:'Pet does not want food'});});
it('WF-VISIT-02-UTCID03 rejects skipped task without reason',async()=>{const f=fixture();await expect(f.task(sitter,{status:'SKIPPED'})).rejects.toThrow();expect(f.visit.workflowResults).toEqual([]);});
it('WF-VISIT-02-UTCID04 forbids customer task completion',async()=>{const f=fixture();await expect(f.task(customer)).rejects.toMatchObject({status:403});expect(f.visit.workflowResults).toEqual([]);});
it('WF-VISIT-02-UTCID05 rejects outdated care acknowledgment',async()=>{const f=fixture({ack:false});await expect(f.task()).rejects.toMatchObject({code:'CARE_INSTRUCTIONS_NOT_ACKNOWLEDGED'});expect(f.visit.workflowResults).toEqual([]);});