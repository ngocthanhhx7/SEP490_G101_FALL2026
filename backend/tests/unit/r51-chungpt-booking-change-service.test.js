import { it, expect, jest } from '@jest/globals';
const coll = name => ({ collection: { name } });
jest.unstable_mockModule('../../src/models/booking-change.model.js', () => ({ bookingChangeModels: () => ({ BookingChangeRequest: coll('bookingchangerequests') }) }));
jest.unstable_mockModule('../../src/models/employee-scheduling.model.js', () => ({ employeeSchedulingModels: () => ({ EmployeeScheduleCommand: coll('employeeschedulecommands') }) }));
jest.unstable_mockModule('../../src/models/notification.model.js', () => ({ notificationModels: () => ({ Notification: coll('notifications') }) }));
jest.unstable_mockModule('../../src/services/settlements/verified-booking-receipts.js', () => ({ readVerifiedBookingReceipts: async (_payments, booking) => booking.paymentState === 'PAID' ? [{ receiptMoney: { currency: 'VND', amountVnd: booking.paymentSnapshot.amountVnd } }] : [] }));
jest.unstable_mockModule('../../src/services/pet-schedule-occupancy.service.js', () => ({ findOverlappingPetVisit: async () => null, findOverlappingGroomingPet: async () => null }));
const { createBookingChangeService } = await import('../../src/services/booking-change/booking-change.service.js');
const { Types } = await import('mongoose');
const oid = value => new Types.ObjectId(value);
const T=Date.parse('2027-01-10T02:00:00Z'), H=3600000;
const B='1'.repeat(24),V='2'.repeat(24),V2='3'.repeat(24),C='4'.repeat(24),U='5'.repeat(24),S='6'.repeat(24),A='7'.repeat(24);
const customer={userId:U,roles:['CUSTOMER'],state:'ACTIVE'}, staff={userId:A,roles:['STAFF'],state:'ACTIVE'};
const at=h=>new Date(T+h*H);
const key='synthetic-change-key';
function matches(row,filter){
  return Object.entries(filter).every(([k,v])=>{
    const x=row[k];
    if(v && typeof v==='object' && !(v instanceof Date) && !v.toHexString && !Array.isArray(v)){
      return Object.entries(v).every(([op,a])=>{
        if(op==='$in')return (Array.isArray(x)?x:[x]).some(y=>a.some(z=>String(y)===String(z)));
        if(op==='$nin')return !a.some(z=>String(z)===String(x));
        if(op==='$ne')return String(x)!==String(a);
        if(op==='$gt')return x>a;
        throw Error('Unsupported mock filter '+op);
      });
    }
    if(Array.isArray(x))return x.some(y=>String(y)===String(v));
    return String(x)===String(v);
  });
}
function fixture({hours=48,two=false,pending=false,expired=false,changed=false}={}){
  const visit=(id,h)=>({_id:oid(id),bookingId:oid(B),sitterId:oid(S),state:'ASSIGNED',startAt:at(h),endAt:at(h+1),version:0,snapshots:{baseVnd:100000,surchargeVnd:0},petIds:[]});
  const v=visit(V,hours);if(changed)v.bookingChangeRequestId=oid(C);
  const rows=[v,...(two?[visit(V2,96)]:[])];
  const booking={_id:oid(B),customerId:oid(U),state:'ASSIGNED',carePlanState:'APPROVED',paymentMode:'PREPAY',paymentState:'PAID',paymentSnapshot:{amountVnd:rows.length*100000},visitIds:rows.map(r=>r._id)};
  const change={_id:oid(C),bookingId:oid(B),customerId:oid(U),scope:'VISIT',state:'PENDING',version:0,items:[{visitId:V,oldVersion:0,oldStartAt:at(hours),oldEndAt:at(hours+1),newStartAt:at(72),newEndAt:at(73)}],pendingVisitIds:[V],removedVisitIds:[],keptVisitIds:[],sentAt:at(-1),expiresAt:expired?at(0):at(hours-6)};
  const data={bookings:[booking],visits:rows,bookingchangerequests:pending?[change]:[],employeeschedulecommands:[],notifications:[],users:[{_id:oid(U),state:'ACTIVE',roles:['CUSTOMER']},{_id:oid(S),state:'ACTIVE',roles:['PET_SITTER'],displayName:'Sitter'},{_id:oid(A),state:'ACTIVE',roles:['STAFF']}],sitterstatuses:[{userId:oid(S),status:'ACTIVE'}],payments:[]};
  function collection(name){
    const all=data[name]??(data[name]=[]);
    const update=(row,patch)=>{Object.assign(row,patch.$set??{});for(const [k,x] of Object.entries(patch.$inc??{}))row[k]=(row[k]??0)+x;return row;};
    return {collectionName:name,findOne:async filter=>all.find(row=>matches(row,filter))??null,
      find:filter=>{let result=all.filter(row=>matches(row,filter));const q={sort:()=>q,limit:n=>{result=result.slice(0,n);return q;},toArray:async()=>result};return q;},
      insertOne:async row=>{all.push(row);return{insertedId:row._id};},
      updateOne:async(filter,patch,opts)=>{const row=all.find(r=>matches(r,filter));if(!row){if(opts?.upsert)all.push({...filter,...patch.$setOnInsert});return{matchedCount:0};}update(row,patch);return{matchedCount:1};},
      findOneAndUpdate:async(filter,patch)=>{const row=all.find(r=>matches(r,filter));return row?update(row,patch):null;}
    };
  }
  const connection={db:{collection,listCollections:({name})=>({toArray:async()=>name.$in.map(n=>({name:n}))})}};
  const q={session:()=>q,select:()=>q,lean:async()=>null};
  const repository={uow:{run:async fn=>fn({})},col:collection,eligible:jest.fn(async()=>undefined),models:{EmployeeScheduleProposal:{findOne:()=>q}}};
  const service=createBookingChangeService({connection,repository,cursorSecret:'synthetic-unit-test-key-32-bytes-long',clock:()=>T});
  const submit=(start=at(72))=>service.submit(customer,B,{scope:'VISIT',visitId:V,startAt:start.toISOString()},key);
  return {service,submit,data,v,change};
}
it('BCH-01-UTCID01 returns eligible visit and unchanged price',async()=>{const f=fixture();expect(await f.service.options(customer,B)).toMatchObject({canChangeBooking:true,visits:[{id:V,canSelect:true,priceVnd:100000}]});});
it('BCH-01-UTCID02 includes the exact 24-hour boundary',async()=>{expect((await fixture({hours:24}).service.options(customer,B)).visits[0].canSelect).toBe(true);});
it('BCH-01-UTCID03 denies a foreign customer',async()=>{await expect(fixture().service.options({...customer,userId:A},B)).rejects.toMatchObject({status:404});});
it('BCH-02-UTCID01 records a pending request without moving the visit',async()=>{const f=fixture();expect(await f.submit()).toMatchObject({state:'PENDING',messageCode:'MSG53'});expect(f.data.bookingchangerequests).toHaveLength(1);expect(f.v.startAt).toEqual(at(48));});
it('BCH-02-UTCID02 rejects a previously changed visit',async()=>{const f=fixture({changed:true});await expect(f.submit()).rejects.toMatchObject({code:'MSG55'});expect(f.data.bookingchangerequests).toHaveLength(0);});
it('BCH-02-UTCID03 rejects another request for a pending visit',async()=>{const f=fixture({pending:true});await expect(f.submit()).rejects.toMatchObject({code:'MSG149'});expect(f.data.bookingchangerequests).toHaveLength(1);});
it('BCH-02-UTCID04 rejects old start less than 24 hours away',async()=>{const f=fixture({hours:18});await expect(f.submit()).rejects.toMatchObject({code:'MSG54'});expect(f.data.bookingchangerequests).toHaveLength(0);});
it('BCH-02-UTCID05 accepts change within booking span without moving the visit',async()=>{const f=fixture({two:true});expect(await f.submit(at(240))).toMatchObject({state:'PENDING'});expect(f.v.startAt).toEqual(at(48));expect(f.data.bookingchangerequests).toHaveLength(1);});
it('BCH-02-UTCID06 rejects new start one millisecond below two hours',async()=>{const f=fixture();await expect(f.submit(new Date(+at(2)-1))).rejects.toMatchObject({code:'MSG54'});expect(f.data.bookingchangerequests).toHaveLength(0);});
it('BCH-03-UTCID01 lists a pending unexpired request',async()=>{expect((await fixture({pending:true}).service.list(staff,{})).items).toMatchObject([{id:C,state:'PENDING'}]);});
it('BCH-03-UTCID02 excludes and expires a request at its deadline',async()=>{const f=fixture({pending:true,expired:true});expect((await f.service.list(staff,{})).items).toEqual([]);expect(f.change.state).toBe('EXPIRED');});
it('BCH-04-UTCID01 returns old time, new time, price and availability',async()=>{const f=fixture({pending:true});expect((await f.service.detail(C)).items[0]).toMatchObject({oldStartAt:at(48),newStartAt:at(72),priceVnd:100000,availability:'AVAILABLE'});});
it('BCH-04-UTCID02 denies a missing request',async()=>{await expect(fixture().service.detail(C)).rejects.toMatchObject({status:404});});