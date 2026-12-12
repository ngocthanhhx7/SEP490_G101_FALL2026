import { it, expect } from '@jest/globals';
import { futureVisit, hasOldVisitChangeLeadTime, chooseChange, buildChangeItems, resultingSchedule, assertSchedule, scheduleViolation } from '../../src/services/booking-change/booking-change-policy.js';
import { bookingChangeDecision, bookingChangeQuery } from '../../src/validators/booking-change.validator.js';
import { validateWorkflow } from '../../src/validators/service-workflow.validator.js';
import { workflowHash, workflowMissing } from '../../src/services/care/workflow-snapshot.service.js';
const T = Date.parse('2027-01-10T02:00:00Z'), H = 3600000;
const V = '1'.repeat(24), V2 = '2'.repeat(24), B = '3'.repeat(24), P = '4'.repeat(24);
const at = hours => new Date(T + hours * H);
const visit = (id = V, hours = 48) => ({ _id: id, state: 'ASSIGNED', startAt: at(hours), endAt: at(hours + 1), version: 0, snapshots: { baseVnd: 100000, surchargeVnd: 0 } });
it('BCH-POL-01-UTCID01 permits a future assigned visit', () => expect(futureVisit(visit(), T)).toBe(true));
it('BCH-POL-01-UTCID02 excludes checked-in visit', () => expect(futureVisit({ ...visit(), checkInAt: at(0) }, T)).toBe(false));
it('BCH-POL-01-UTCID03 excludes cancelled visit', () => expect(futureVisit({ ...visit(), state: 'CANCELLED' }, T)).toBe(false));
it('BCH-POL-02-UTCID01 accepts exactly 24 hours', () => expect(hasOldVisitChangeLeadTime(visit(V,24), T)).toBe(true));
it('BCH-POL-02-UTCID02 rejects one millisecond below 24 hours', () => expect(hasOldVisitChangeLeadTime({ startAt: new Date(+at(24)-1) }, T)).toBe(false));
it('BCH-POL-02-UTCID03 rejects 18 hours', () => expect(hasOldVisitChangeLeadTime(visit(V,18), T)).toBe(false));
it('BCH-POL-02-UTCID04 permits the exact 24-hour boundary', () => expect(hasOldVisitChangeLeadTime(visit(V,24), T)).toBe(true));
it('BCH-POL-04-UTCID01 selects one requested visit', () => {
  const row = visit(); expect(chooseChange({ scope:'VISIT', visitId:V, startAt:at(72) }, [row], T).selected).toEqual([{visit:row,startAt:at(72)}]);
});
it('BCH-POL-04-UTCID02 rejects a visit outside the booking', () => expect(() => chooseChange({scope:'VISIT',visitId:V2,startAt:at(72)},[visit()],T)).toThrow(expect.objectContaining({status:404})));
it('BCH-POL-04-UTCID03 includes a visit with exactly 24 hours lead', () => expect(chooseChange({scope:'BOOKING',firstDay:'2027-01-15',times:['09:00']},[visit(V,24)],T).selected[0].visit._id).toBe(V));
it('BCH-POL-04-UTCID04 preserves the interval between visits', () => {
  const rows = chooseChange({scope:'BOOKING',firstDay:'2027-01-15',times:['09:00']},[visit(),visit(V2,72)],T).selected;
  expect(rows[0].startAt.toISOString()).toBe('2027-01-15T02:00:00.000Z'); expect(rows[1].startAt-rows[0].startAt).toBe(24*H);
});
it('BCH-POL-06-UTCID01 preserves duration and old version without mutation', () => {
  const row = visit(); expect(buildChangeItems([{visit:row,startAt:at(72)}])).toEqual([{visitId:V,oldVersion:0,oldStartAt:at(48),oldEndAt:at(49),newStartAt:at(72),newEndAt:at(73)}]); expect(row.startAt).toEqual(at(48));
});
it('BCH-POL-06-UTCID02 builds one item per selected visit', () => {
  const rows = buildChangeItems([{visit:visit(),startAt:at(72)},{visit:visit(V2,72),startAt:at(96)}]); expect(rows.map(r=>r.visitId)).toEqual([V,V2]); expect(rows[1].newEndAt-rows[1].newStartAt).toBe(H);
});
it('BCH-POL-08-UTCID01 preserves the price and original row', () => {
  const row=visit(); const changed=resultingSchedule([row],buildChangeItems([{visit:row,startAt:at(72)}])); expect(changed[0]).toMatchObject({startAt:at(72),snapshots:row.snapshots}); expect(row.startAt).toEqual(at(48));
});
it('BCH-POL-08-UTCID02 preserves an untouched visit', () => {
  const row=visit(), other=visit(V2,96); expect(resultingSchedule([row,other],buildChangeItems([{visit:row,startAt:at(72)}]))[1]).toEqual(other);
});
it('BCH-POL-10-UTCID01 accepts a schedule without violations', () => expect(()=>assertSchedule(null,false)).not.toThrow());
it('BCH-POL-10-UTCID02 accepts 60 visits and rejects 61', () => {
  const rows=Array.from({length:61},(_,i)=>visit(String(i),48+Math.floor(i/3)*24+(i%3)));
  expect(()=>assertSchedule(scheduleViolation(rows.slice(0,60)),false)).not.toThrow();
  expect(()=>assertSchedule(scheduleViolation(rows),false)).toThrow(expect.objectContaining({status:422,code:'MSG150'}));
});
it('BCH-POL-10-UTCID03 reports MSG151 to Staff', () => expect(()=>assertSchedule({code:'MSG148',reasonCode:'VISIT_BEFORE_PREVIOUS_END'},true)).toThrow(expect.objectContaining({status:422,code:'MSG151'})));
it('BCH-INPUT-02-UTCID01 accepts APPROVE', () => expect(bookingChangeDecision({action:'APPROVE',expectedVersion:0})).toEqual({action:'APPROVE',expectedVersion:0}));
it('BCH-INPUT-02-UTCID02 accepts REJECT', () => expect(bookingChangeDecision({action:'REJECT',expectedVersion:0})).toEqual({action:'REJECT',expectedVersion:0}));
it('BCH-INPUT-02-UTCID03 rejects missing decision', () => expect(()=>bookingChangeDecision({expectedVersion:0})).toThrow());
it('BCH-INPUT-03-UTCID01 permits an unfiltered queue', () => expect(bookingChangeQuery({}).bookingId).toBeNull());
it('BCH-INPUT-03-UTCID02 preserves booking filter', () => expect(bookingChangeQuery({bookingId:B}).bookingId).toBe(B));
const step = (required=true) => ({stepId:'food',title:'Feeding',instructions:'Follow confirmed instructions',phase:'EXECUTION',scope:'PER_PET',inputType:'CONFIRMATION',required,canSkip:true,safetyCritical:false,customerVisible:true,photoSlots:[],species:[],locations:[],fields:[]});
const definition = (required=true) => ({title:'Sample checklist',steps:[step(required)]});
it('WF-INPUT-07-UTCID01 preserves required task content', () => expect(validateWorkflow(definition()).steps[0]).toMatchObject({title:'Feeding',required:true,instructions:'Follow confirmed instructions'}));
it('WF-INPUT-07-UTCID02 preserves an optional task', () => expect(validateWorkflow(definition(false)).steps[0].required).toBe(false));
const workflowVisit = results => {
  const d=definition(); return { location:'HOME', snapshots:{workflow:{definition:d,hash:workflowHash(d)},pets:[{id:P,species:'DOG'}]},workflowResults:results };
};
it('WF-SNAP-04-UTCID01 identifies a missing required task', () => expect(workflowMissing(workflowVisit([]),['EXECUTION'])).toEqual([{taskKey:'food:'+P,stepId:'food',petId:P,reasons:['TASK_REQUIRED']}]));
it('WF-SNAP-04-UTCID02 accepts a completed task', () => expect(workflowMissing(workflowVisit([{taskKey:'food:'+P,status:'COMPLETED'}]),['EXECUTION'])).toEqual([]));
it('WF-SNAP-04-UTCID03 accepts a skipped task with a reason', () => expect(workflowMissing(workflowVisit([{taskKey:'food:'+P,status:'SKIPPED',skipReason:'Pet does not want food'}]),['EXECUTION'])).toEqual([]));