import { expect, it } from '@jest/globals';
import { normalizeSearchText, formatSpeciesSummary, formatLocationsSummary, serviceDetailPath, extractCatalogCategories, filterAndSortServices, buildAppliedFilters } from '../../src/components/public/service-catalog/service-catalog-helpers.js';
import { normalizeCounterBookingService, buildCounterBookingInput } from '../../src/utils/counter-booking.js';
const filters={query:'',species:'ALL',category:'ALL',location:'ALL',sort:'DEFAULT'};
const services=[
  {id:'cat',name:'Chăm mèo',species:['CAT'],price:{amountVnd:200000},details:{category:'Care',locations:['FACILITY']}},
  {id:'dog',name:'Chăm chó',species:['DOG'],details:{category:'Care',locations:['HOME']}},
  {id:'walk',name:'Đi dạo',species:['DOG'],price:{amountVnd:100000},details:{category:'Walking',locations:['HOME']}},
];
const counterState={customer:{id:'c1'},petIds:['p1'],lines:[{serviceId:'s1',petIds:['p1'],location:'HOME',visitCount:1,starts:['2026-12-14T09:00'],addressId:'a1'}],pickup:false,date:'2026-12-14',time:'09:00',paymentMethod:'CASH'};

it("R51-C234-01-UTCID01 Returns lowercase accent-insensitive text.", ()=>{expect(normalizeSearchText('ĐI DẠO')).toBe('di dao');});
it("R51-C234-01-UTCID02 Returns empty string.", ()=>{expect(normalizeSearchText(null)).toBe('');});
it("R51-C234-01-UTCID03 Returns empty string.", ()=>{expect(normalizeSearchText('')).toBe('');});
it("R51-C234-02-UTCID01 Returns Vietnamese labels joined by comma.", ()=>{expect(formatSpeciesSummary(['DOG','CAT'])).toBe('Chó, Mèo');});
it("R51-C234-02-UTCID02 Returns empty string.", ()=>{expect(formatSpeciesSummary(null)).toBe('');});
it("R51-C234-02-UTCID03 Returns empty string.", ()=>{expect(formatSpeciesSummary([])).toBe('');});
it("R51-C234-03-UTCID01 Returns both localized labels separated by middle dot.", ()=>{expect(formatLocationsSummary(['HOME','FACILITY'])).toBe('Tại nhà · Tại cửa hàng');});
it("R51-C234-03-UTCID02 Returns empty string.", ()=>{expect(formatLocationsSummary(null)).toBe('');});
it("R51-C234-03-UTCID03 Returns empty string.", ()=>{expect(formatLocationsSummary([])).toBe('');});
it("R51-C234-04-UTCID01 Returns /services/ identifier.", ()=>{expect(serviceDetailPath('service-123')).toBe('/services/service-123');});
it("R51-C234-04-UTCID02 Encodes reserved characters as one path segment.", ()=>{expect(serviceDetailPath('a/b?x')).toBe('/services/a%2Fb%3Fx');});
it("R51-C234-04-UTCID03 Encodes space.", ()=>{expect(serviceDetailPath('a b')).toBe('/services/a%20b');});
it("R51-C234-05-UTCID01 Returns unique categories sorted alphabetically.", ()=>{expect(extractCatalogCategories([{details:{category:'B'}},{details:{category:'A'}},{details:{category:'B'}}])).toEqual(['A','B']);});
it("R51-C234-05-UTCID02 Omits missing categories.", ()=>{expect(extractCatalogCategories([{}, {details:{category:''}}])).toEqual([]);});
it("R51-C234-05-UTCID03 Returns empty list.", ()=>{expect(extractCatalogCategories([])).toEqual([]);});
it("R51-C234-06-UTCID01 Returns only accented matching dog walking service.", ()=>{expect(filterAndSortServices(services,{...filters,query:'di dao',species:'DOG',location:'HOME'}).map(s=>s.id)).toEqual(['walk']);});
it("R51-C234-06-UTCID02 Sorts priced services low to high, unpriced last; original list not mutated.", ()=>{expect(filterAndSortServices(services,{...filters,sort:'PRICE_ASC'}).map(s=>s.id)).toEqual(['walk','cat','dog']);expect(services.map(s=>s.id)).toEqual(['cat','dog','walk']);});
it("R51-C234-06-UTCID03 Sorts high to low, unpriced last.", ()=>{expect(filterAndSortServices(services,{...filters,sort:'PRICE_DESC'}).map(s=>s.id)).toEqual(['cat','walk','dog']);});
it("R51-C234-06-UTCID04 Returns no results.", ()=>{expect(filterAndSortServices(services,{...filters,query:'unmatched'})).toEqual([]);});
it("R51-C234-06-UTCID05 Returns empty list.", ()=>{expect(filterAndSortServices([],filters)).toEqual([]);});
it("R51-C234-07-UTCID01 Returns trimmed query and dog/category filter chips.", ()=>{expect(buildAppliedFilters({...filters,query:'  đi dạo  ',species:'DOG',category:'Walking'})).toEqual([{key:'q',label:'Từ khóa: “đi dạo”'},{key:'species',label:'Thú cưng: Chó'},{key:'category',label:'Nhóm: Walking'}]);});
it("R51-C234-07-UTCID02 Displays supplied labels instead of crashing (defensive technical contract).", ()=>{expect(buildAppliedFilters({...filters,species:'OTHER',location:'UNKNOWN',sort:'CUSTOM'}).map(x=>x.key)).toEqual(['species','location','sort']);});
it("R51-C234-07-UTCID03 Returns no chips.", ()=>{expect(buildAppliedFilters(filters)).toEqual([]);});
it("R51-C236-01-UTCID01 Preserves service identity, price, shop location and GROOMING workflow.", ()=>{expect(normalizeCounterBookingService({id:'s1',name:'Groom',spa:true,locations:['FACILITY'],priceVnd:100000,category:'Grooming'})).toMatchObject({id:'s1',spa:true,priceVnd:100000,locations:['FACILITY'],executionWorkflow:'GROOMING'});});
it("R51-C236-01-UTCID02 Drops unknown location and returns null price.", ()=>{expect(normalizeCounterBookingService({id:'s1',name:'Care',locations:['UNKNOWN'],priceVnd:'100'})).toMatchObject({locations:[],priceVnd:null,executionWorkflow:'VISIT_BASED'});});
it("R51-C236-01-UTCID03 Uses VISIT_BASED and preserves HOME.", ()=>{expect(normalizeCounterBookingService({id:'s2',name:'Care',spa:false,locations:['HOME']})).toMatchObject({spa:false,executionWorkflow:'VISIT_BASED',locations:['HOME']});});
it("R51-C236-02-UTCID01 Preserves draftId, trimmed care note, answers, selected address and explicit Vietnam time.", ()=>{const input=buildCounterBookingInput({...counterState,draftId:'draft-1',answers:{a:'yes'},careNote:'  Brush coat  '});expect(input).toMatchObject({customerId:'c1',draftId:'draft-1',careNote:'Brush coat',answers:{a:'yes'},lines:[{serviceId:'s1',location:'HOME',visitCount:1,starts:['2026-12-14T09:00:00+07:00'],addressId:'a1'}]});});
it("R51-C236-02-UTCID02 Omits careNote; does not send blank note.", ()=>{expect(buildCounterBookingInput({...counterState,careNote:'   '})).not.toHaveProperty('careNote');});
it("R51-C236-02-UTCID03 Omits visit timing/address fields for shop grooming.", ()=>{const result=buildCounterBookingInput({...counterState,lines:[{serviceId:'spa',petIds:['p1'],spa:true,location:'FACILITY'}]});expect(result.lines).toEqual([{serviceId:'spa',petIds:['p1'],location:'FACILITY'}]);});
