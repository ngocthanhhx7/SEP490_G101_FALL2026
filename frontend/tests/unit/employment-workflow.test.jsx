import { createEmploymentDocumentApi } from '../../src/services/employment-document-api.js';
import { EmploymentContractPrint } from '../../src/components/payroll/EmploymentContractPrint.jsx';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { EmploymentContractEditor } from '../../src/components/payroll/EmploymentContractEditor.jsx';
import { AutomaticPayrollForm } from '../../src/components/payroll/AutomaticPayrollForm.jsx';
jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: () => ({ getCsrfToken: () => 'synthetic-csrf' }) }));
const application={id:'a'.repeat(24),version:2,state:'INTERVIEW',displayName:'Synthetic employee',employmentType:'FULL_TIME'};
const terms={employerName:'Synthetic employer',employerPhone:'0900000001',employerEmail:'employer@example.test',employeePhone:'0900000002',employeeEmail:'employee@example.test',employerAddress:'Synthetic address',registrationNumber:'SYNTHETIC',representativeName:'Synthetic representative',representativeTitle:'Director',authorityBasis:'Synthetic authority',employeeName:'Synthetic employee',nationality:'Việt Nam',dateOfBirth:'1990-04-12',gender:'Nam',residence:'Synthetic residence',identityNumber:'012345678901',identityIssuedOn:'2020-01-01',identityIssuedBy:'Synthetic authority',jobTitle:'Pet care',duties:'Synthetic care',workplace:'Synthetic Hanoi',workplaceRegion:1,workplaceReference:'Synthetic I',signingPlace:'Hanoi',plannedSigningOn:'2026-11-05',effectiveOn:'2026-11-06',termType:'INDEFINITE',employmentType:'FULL_TIME',dailyMinutes:480,weeklyMinutes:2400,weekdays:[1,2,3,4,5],monthlyBaseVnd:10000000,monthlyAllowanceVnd:0,payMethod:'Bank',paySchedule:'2026-12-05',salaryReview:'Annual',restRules:'08–17; rest1h',protection:'Synthetic safety',insurance:'Statutory',training:'Before work'};
test('issued contract prints complete terms and requires actual dual signature before reporting verified',async()=>{
  const doc={id:'b'.repeat(24),terms,reference:'HDLD-SYNTHETIC',employeeCode:'NV-SYNTHETIC',revision:1,termsHash:'c'.repeat(64),templateVersion:'synthetic-v1',state:'ISSUED'};
  const api={get:jest.fn().mockResolvedValue({current:doc,history:[]}),decide:jest.fn().mockResolvedValue({...doc,state:'SIGNED'})},onVerified=jest.fn();
  render(<EmploymentContractEditor application={application} api={api} onVerified={onVerified}/>);
  await screen.findByRole('button',{name:'In hợp đồng / Lưu PDF'});
  expect(screen.getAllByText(/HDLD-SYNTHETIC/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Ngày hai bên đã ký'),{target:{value:'2026-11-05'}});
  fireEvent.change(screen.getByLabelText('Vị trí lưu bản gốc / hồ sơ ký'),{target:{value:'Synthetic physical archive'}});
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button',{name:'Xác nhận hợp đồng hai bên đã ký'}));
  await waitFor(()=>expect(onVerified).toHaveBeenCalledWith(true));
  expect(api.decide.mock.calls[0][2]).toMatchObject({action:'SIGN',termsHash:doc.termsHash,bothPartiesSigned:true});
});
test('unknown signing acknowledgement keeps original payload and key and locks inputs',async()=>{
  const doc={id:'b'.repeat(24),terms,reference:'HDLD-SYNTHETIC',revision:1,termsHash:'c'.repeat(64),state:'DRAFT'};
  const api={get:jest.fn().mockResolvedValue({current:doc,history:[]}),decide:jest.fn().mockRejectedValueOnce({code:'NETWORK_ERROR'}).mockResolvedValue({...doc,state:'ISSUED'})};
  render(<EmploymentContractEditor application={application} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Chốt nội dung bản in để ký'}));
  fireEvent.click(await screen.findByRole('button',{name:'Kiểm tra lại cùng yêu cầu hợp đồng'}));
  await waitFor(()=>expect(api.decide).toHaveBeenCalledTimes(2));expect(api.decide.mock.calls[0]).toEqual(api.decide.mock.calls[1]);
});
test('automatic payroll chooses employees by name, derives preview and preserves uncertain save',async()=>{
  const draft={sourceHash:'a'.repeat(64),breakdown:{baseVnd:10000000,otherLawfulDeductionsVnd:50000,payableVnd:8950000},scheduledMonthMinutes:10080,plannedPeriodMinutes:10080,paidPeriodMinutes:10080,serviceCredits:0,contract:{paySchedule:'05 next month'},warnings:[],calendar:[]};
  let saves=0;
  const request=jest.fn(async(path)=>{
    if(path==='/payroll/employees')return {data:{items:[{id:application.id,displayName:'Synthetic employee',employeeCode:'NV-SYNTHETIC',automaticReady:true}]}};
    if(path.endsWith('/preview'))return {data:draft};
    if(++saves===1)throw {code:'TIMEOUT'};
    return {data:{id:'b'.repeat(24),status:'PREPARED'}};
  });
  render(<AutomaticPayrollForm request={request}/>);
  await screen.findByRole('option',{name:/Synthetic employee/});
  fireEvent.change(screen.getByLabelText('Nhân viên'),{target:{value:application.id}});
  fireEvent.submit(screen.getByRole('button',{name:'Tạo bản nháp và xem cách tính'}).closest('form'));
  const preview = (await screen.findByRole('heading', { name: 'Kiểm tra trước khi lập phiếu' })).closest('section');
  expect([...preview.querySelectorAll('dt')].map(row => row.textContent)).toEqual([
    'Lương cơ bản', 'Phụ cấp cố định', 'Hoa hồng', 'Thưởng KPI', 'Làm thêm / ban đêm', 'Tổng gross',
    'Bảo hiểm người lao động', 'Thuế TNCN', 'Khoản khấu trừ hợp lệ', 'Đối trừ tạm ứng', 'Dự kiến thực nhận'
  ]);
  const deduction = within(preview).getByText('Khoản khấu trừ hợp lệ').closest('div');
  expect(deduction.querySelector('dd')).toHaveTextContent('50.000 ₫');
  const payable = within(preview).getByText('Dự kiến thực nhận').closest('div');
  expect(payable.querySelector('dd')).toHaveTextContent('8.950.000 ₫');
  fireEvent.click(await screen.findByRole('button',{name:'Lập phiếu chờ duyệt từ bản này'}));
  fireEvent.click(await screen.findByRole('button',{name:'Kiểm tra lại cùng yêu cầu phiếu lương'}));
  await screen.findByText('Đã lập phiếu chờ duyệt từ nguồn đã kiểm tra.');
  const writes=request.mock.calls.filter(([path])=>path.endsWith('/from-sources'));expect(writes[0]).toEqual(writes[1]);
});

test('UC76 blocks saving incomplete review and re-previews confirmed KPI and advances before save',async()=>{
  const base={sourceHash:'a'.repeat(64),breakdown:{baseVnd:10000000,payableVnd:10000000},scheduledMonthMinutes:10400,plannedPeriodMinutes:10400,paidPeriodMinutes:10400,serviceCredits:1,contract:{},warnings:[],calendar:[],
    kpiReview:{required:true,completedMinutes:60,onTimeBps:10000,reportBps:10000,targetMinutes:0},
    advanceReview:{required:true,items:[{id:'d'.repeat(24),agreementReference:'TU-202611-000001',settlementPeriod:'2026-11',amountVnd:1000000,allocatedVnd:0,remainingVnd:1000000}]},reviewRequired:true};
  const request=jest.fn(async(path,options)=>{
    if(path==='/payroll/employees')return {data:{items:[{id:application.id,displayName:'Synthetic employee',automaticReady:true}]}};
    if(path.endsWith('/preview'))return {data:options.body.advancesReviewed?{...base,sourceHash:'b'.repeat(64),reviewRequired:false,kpiReview:{...base.kpiReview,required:false,targetMinutes:60},advanceReview:{...base.advanceReview,required:false},breakdown:{...base.breakdown,bonusVnd:1000000,paidAdvanceVnd:1000000}}:base};
    return {data:{id:'b'.repeat(24),status:'PREPARED'}};
  });
  render(<AutomaticPayrollForm request={request}/>);
  await screen.findByRole('option',{name:/Synthetic employee/});
  fireEvent.submit(screen.getByRole('button',{name:'Tạo bản nháp và xem cách tính'}).closest('form'));
  const save=await screen.findByRole('button',{name:'Lập phiếu chờ duyệt từ bản này'});
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Mục tiêu phút chăm sóc tháng đã duyệt'),{target:{value:'60'}});
  fireEvent.change(screen.getByLabelText('Kết luận vi phạm nghiêm trọng trong tháng'),{target:{value:'no'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/đồng ý đưa toàn bộ khoản đến hạn/}));
  fireEvent.click(screen.getByRole('button',{name:'Cập nhật bản nháp sau đối chiếu'}));
  await waitFor(()=>expect(save).toBeEnabled());
  fireEvent.click(save);
  await screen.findByText('Đã lập phiếu chờ duyệt từ nguồn đã kiểm tra.');
  expect(request.mock.calls.find(([path])=>path.endsWith('/from-sources'))[1].body).toMatchObject({sourceHash:'b'.repeat(64),input:{kpiReviewed:true,kpiTargetMinutes:60,seriousViolationConfirmed:false,advancesReviewed:true}});
});

test.each([['FULL_TIME',2400,'40'],['PART_TIME',1200,'20']])('minimum contract %s prints hours without a fixed daily calendar', (employmentType,minimumWeeklyMinutes,hours)=>{
  const {container}=render(<EmploymentContractPrint document={{reference:'HDLD-SYNTHETIC',employeeCode:'NV-SYNTHETIC',termsHash:'c'.repeat(64),state:'ISSUED',terms:{...terms,weekdays:undefined,dailyMinutes:undefined,employmentType,workScheduleMode:'SELF_REGISTERED',minimumWeeklyMinutes}}}/>);
  expect(container.textContent).toContain(hours+' giờ/tuần');
  expect(container.textContent).toContain('tự đăng ký ngày, giờ làm cụ thể');
  expect(container.textContent).not.toContain('các ngày theo tuần:');
});
test('new draft editor has no weekday or daily-hours input',async()=>{
  render(<EmploymentContractEditor application={application} api={{get:jest.fn().mockResolvedValue({current:null,history:[]})}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
  expect(screen.queryByLabelText('Phút làm việc/ngày')).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.getByText(/Tối thiểu 40 giờ/)).toBeInTheDocument();
});

test('new contract fills applicant and Admin fields while saved draft values take priority',async()=>{
  const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{identityNumber:'012345678901',dateOfBirth:'1990-04-12',representativeName:'Synthetic Admin',employerEmail:'admin@example.test'},sources:{},warnings:[]}})};
  const first=render(<EmploymentContractEditor application={application} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
  expect(screen.getByLabelText('Số căn cước/hộ chiếu')).toHaveValue('012345678901');
  expect(screen.getByLabelText('Ngày sinh')).toHaveTextContent('12/04/1990');expect(screen.getByLabelText('Ngày sinh').tagName).toBe('OUTPUT');expect(screen.getByLabelText('Người đại diện ký')).toHaveValue('Synthetic Admin');
  expect(screen.getByLabelText('Người đại diện ký').tagName).toBe('INPUT');
  fireEvent.change(screen.getByLabelText('Chế độ xét nâng lương'),{target:{value:'Edited review'}});
  expect(screen.getByLabelText('Chế độ xét nâng lương')).toHaveValue('Edited review');
  expect(screen.getByLabelText('Tên pháp lý bên Paw World Care')).toHaveValue('');
  expect(screen.getByLabelText('Tên pháp lý bên Paw World Care').tagName).toBe('INPUT');
  first.unmount();
  render(<EmploymentContractEditor application={application} api={{get:jest.fn().mockResolvedValue({current:{id:'b'.repeat(24),state:'DRAFT',terms,revision:1},history:[],prefill:{terms:{representativeName:'Other Admin'},warnings:[]}})}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Tạo bản sửa hợp đồng'}));
  expect(screen.getByLabelText('Người đại diện ký')).toHaveValue(terms.representativeName);
});

test('prefill transport rejects malformed private hints instead of rendering an invalid form',async()=>{
  const bad=createEmploymentDocumentApi(jest.fn().mockResolvedValue({data:{history:[],prefill:{terms:{identityNumber:123},sources:{},warnings:[]}}}));
  await expect(bad.get(application.id)).rejects.toMatchObject({code:'INVALID_RESPONSE'});
  const legacy=createEmploymentDocumentApi(jest.fn().mockResolvedValue({data:{current:null,history:[]}}));
  await expect(legacy.get(application.id)).resolves.toMatchObject({history:[]});
});

test('contract validation identifies fields and preserves entered values for correction',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,sources:{},warnings:[]}}),save:jest.fn().mockRejectedValue({status:422,code:'VALIDATION_FAILED',fields:{plannedSigningOn:'SIGN_BEFORE_EFFECTIVE',identityNumber:'IDENTITY_NUMBER'}})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 fireEvent.change(screen.getByLabelText('Chế độ xét nâng lương'),{target:{value:'Edited review'}});
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(await screen.findByRole('alert')).toHaveTextContent('Ngày ký ghi trên bản in');
 expect(screen.getByRole('alert')).toHaveFocus();
 fireEvent.click(screen.getByRole('link',{name:'Ngày ký ghi trên bản in',exact:true}));
 expect(screen.getByLabelText('Ngày ký ghi trên bản in')).toHaveFocus();
 expect(screen.getByLabelText('Ngày ký ghi trên bản in')).toHaveAttribute('aria-invalid','true');
 expect(screen.getByLabelText('Số căn cước/hộ chiếu')).toHaveAttribute('aria-invalid','true');
 expect(screen.getByLabelText('Chế độ xét nâng lương')).toHaveValue('Edited review');
 expect(screen.queryByRole('button',{name:'Kiểm tra lại cùng yêu cầu hợp đồng'})).not.toBeInTheDocument();
});
test('draft print remains visibly unsigned and never issues a contract',async()=>{
 const doc={id:'b'.repeat(24),terms,reference:'HDLD-SYNTHETIC',state:'DRAFT',revision:1};
 const api={get:jest.fn().mockResolvedValue({current:doc,history:[]}),decide:jest.fn()};
 const print=jest.spyOn(window,'print').mockImplementation(()=>{});
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'In bản nháp / Lưu PDF'}));
 expect(print).toHaveBeenCalledTimes(1);expect(api.decide).not.toHaveBeenCalled();
 expect(screen.getAllByText('BẢN NHÁP – CHƯA CHỐT ĐỂ KÝ').length).toBeGreaterThan(0);print.mockRestore();
});

test('gender is readonly from the application prefill and sent unchanged',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,gender:'Nam'},warnings:[]}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 expect(screen.getByLabelText('Giới tính').tagName).toBe('OUTPUT');
 expect(screen.getByLabelText('Giới tính')).toHaveTextContent('Nam');
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 await waitFor(()=>expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save.mock.calls[0][1].terms.gender).toBe('Nam');
});

test('new contract uses readonly defaults and DD/MM/YYYY dates, deriving a fixed term from months',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,warnings:[]}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 expect(screen.getByLabelText('Hình thức làm việc').options[1]).toHaveTextContent('Bán thời gian');
 expect(screen.queryByLabelText('Thời hạn',{exact:true})).not.toBeInTheDocument();
 expect(screen.getByLabelText('Thời hạn (tháng)')).toHaveAttribute('type','number');
 for(const [label,value] of [['Tên pháp lý bên Paw World Care',terms.employerName],['Mã đăng ký/MST bên sử dụng lao động',terms.registrationNumber],['Địa chỉ đăng ký',terms.employerAddress],['Địa điểm ký',terms.signingPlace],['Chức danh đại diện',terms.representativeTitle],['Căn cứ thẩm quyền / ủy quyền',terms.authorityBasis]]){
   expect(screen.getByLabelText(label)).toHaveValue(value);
   expect(screen.getByLabelText(label).tagName).toBe('INPUT');
 }
 for(const label of ['Họ tên người lao động','Điện thoại người lao động','Email người lao động (nếu không có, ghi Không có)','Quốc tịch (mẫu cho công dân Việt Nam)','Điện thoại bên sử dụng lao động'])
   expect(screen.getByLabelText(label).tagName).toBe('OUTPUT');
 for(const [label,value] of [['Email bên sử dụng lao động (nếu không có, ghi Không có)',terms.employerEmail],['Chức danh công việc',terms.jobTitle],['Nhiệm vụ và phạm vi chăm sóc',terms.duties]]){
   expect(screen.getByLabelText(label).tagName).toBe('OUTPUT');
   expect(screen.getByLabelText(label)).toHaveTextContent(value);
 }
 expect(screen.getByLabelText('Người đại diện ký')).toHaveValue(terms.representativeName);
 expect(screen.getByLabelText('Ngày cấp giấy tờ')).toHaveValue('2020-01-01');
 expect(screen.getByLabelText('Ngày ký ghi trên bản in').tagName).toBe('OUTPUT');
 expect(screen.getByLabelText('Ngày sinh')).toHaveTextContent('12/04/1990');
 expect(screen.getByLabelText('Ngày bắt đầu hiệu lực')).toHaveValue('2026-11-06');
 expect(screen.getByLabelText('Ngày bắt đầu hiệu lực')).toHaveAttribute('type','date');
 expect(screen.getByLabelText('Ngày trả lương định kỳ').tagName).toBe('TEXTAREA');
 expect(screen.getByLabelText('Ngày trả lương định kỳ')).toHaveValue('Ngày 15 hàng tháng');
 const salary=screen.getByLabelText('Lương gross theo công việc/tháng (VND)');
 expect(salary).toHaveAttribute('type','number');
 expect(salary).toHaveAttribute('readonly');
 expect(salary).toHaveValue(10000000);
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.change(screen.getByLabelText('Ngày trả lương định kỳ'),{target:{value:'06/12'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 await waitFor(()=>expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save.mock.calls[0][1].terms).toMatchObject({termType:'FIXED',endsOn:'2027-01-06',effectiveOn:'2026-11-06',paySchedule:'06/12',monthlyBaseVnd:10000000,employerEmail:terms.employerEmail,representativeName:terms.representativeName,authorityBasis:terms.authorityBasis,jobTitle:terms.jobTitle,duties:terms.duties});
});

test('contract workplace reference comes from the sitter registered commune',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,warnings:[]}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 const one=render(<EmploymentContractEditor application={{...application,workAreas:['Xã Mẫu']}} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 expect(screen.getByLabelText('Địa điểm/phạm vi làm việc cụ thể')).toHaveValue('Xã Mẫu');
 expect(screen.getByLabelText('Phường/xã và căn cứ xác định vùng lương')).toHaveValue('Xã Mẫu');
 one.unmount();
 render(<EmploymentContractEditor application={{...application,workAreas:['Xã Mẫu','Phường Hai']}} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 const area=screen.getByLabelText('Phường/xã và căn cứ xác định vùng lương');
 expect(area.tagName).toBe('SELECT');
 expect(area).toHaveValue('');
 fireEvent.change(area,{target:{value:'Phường Hai'}});
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 await waitFor(()=>expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save.mock.calls[0][1].terms.workplaceReference).toBe('Phường Hai');
});

test('payment schedule is a text block with a monthly default',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,paySchedule:''},warnings:[]}})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 const input=screen.getByLabelText('Ngày trả lương định kỳ');
 expect(input.tagName).toBe('TEXTAREA');
 expect(input).toHaveAttribute('readonly');
 expect(input).toHaveValue('Ngày 15 hàng tháng');
});

test('missing applicant particulars never create a draft',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,gender:'',residence:'',identityIssuedBy:''},warnings:[]}}),save:jest.fn()};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(screen.getByRole('alert')).toHaveTextContent('Giới tính');
 expect(api.save).not.toHaveBeenCalled();
});

test('legacy interview can supply missing gender and residence from checked documents',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,gender:'',residence:''},warnings:['Đối chiếu giấy tờ.']}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 const gender=screen.getByRole('combobox',{name:'Giới tính'});
 const residence=screen.getByRole('textbox',{name:'Nơi cư trú'});
 expect(Array.from(gender.options).map(option=>option.value)).toEqual(['','Nam','Nữ','Khác']);
 fireEvent.change(gender,{target:{value:'Nữ'}});
 fireEvent.change(residence,{target:{value:'Hà Nội theo giấy tờ'}});
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 await waitFor(()=>expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save.mock.calls[0][1].terms).toMatchObject({gender:'Nữ',residence:'Hà Nội theo giấy tờ'});
});

test('legal entity fields have no invented defaults and must be supplied before saving',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,employerName:undefined,registrationNumber:undefined,employerAddress:undefined,authorityBasis:undefined,signingPlace:undefined},warnings:[]}}),save:jest.fn()};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 for(const label of ['Tên pháp lý bên Paw World Care','Mã đăng ký/MST bên sử dụng lao động','Địa chỉ đăng ký','Căn cứ thẩm quyền / ủy quyền','Địa điểm ký']){
   expect(screen.getByLabelText(label)).toHaveValue('');
   expect(screen.getByLabelText(label)).not.toHaveAttribute('required');
 }
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(screen.getAllByText('Trường này là bắt buộc.').length).toBeGreaterThan(0);
 expect(screen.queryByText(/Vui lòng bổ sung thông tin/)).not.toBeInTheDocument();
 expect(api.save).not.toHaveBeenCalled();
});

test('legacy applicant can fill missing identity issue details before saving a revision',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,identityIssuedOn:undefined,identityIssuedBy:undefined},warnings:['Hồ sơ cũ thiếu thông tin giấy tờ.']}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 expect(screen.getByLabelText('Ngày cấp giấy tờ')).toHaveAttribute('type','date');
 expect(screen.getByLabelText('Ngày cấp giấy tờ')).toHaveValue('');
 fireEvent.change(screen.getByLabelText('Ngày cấp giấy tờ'),{target:{value:'2020-01-01'}});
 fireEvent.change(screen.getByLabelText('Nơi cấp'),{target:{value:'Cơ quan kiểm thử'}});
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 await waitFor(()=>expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save.mock.calls[0][1].terms).toMatchObject({identityIssuedOn:'2020-01-01',identityIssuedBy:'Cơ quan kiểm thử'});
});

test('effective date uses a native date input before saving',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,warnings:[]}}),save:jest.fn()};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 const effectiveOn=screen.getByLabelText('Ngày bắt đầu hiệu lực');
 expect(effectiveOn).toHaveAttribute('type','date');
 fireEvent.change(effectiveOn,{target:{value:'2027-02-28'}});
 expect(effectiveOn).toHaveValue('2027-02-28');
 expect(api.save).not.toHaveBeenCalled();
});

test.each(['DRAFT','ISSUED'])('legacy invalid gender in %s requires revision before issue, print or sign',async(state)=>{
 const doc={id:'b'.repeat(24),terms:{...terms,gender:'Name'},reference:'HDLD-SYNTHETIC',state,revision:1};
 const api={get:jest.fn().mockResolvedValue({current:doc,history:[]}),decide:jest.fn()};
 render(<EmploymentContractEditor application={application} api={api}/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('Giới tính trong bản này không hợp lệ');
 expect(screen.getByRole('button',{name:/Lưu PDF/})).toBeDisabled();
 expect(screen.getByRole('button',{name:state==='DRAFT'?'Chốt nội dung bản in để ký':'Xác nhận hợp đồng hai bên đã ký'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Tạo bản sửa hợp đồng'}));
 expect(screen.getByRole('combobox',{name:'Giới tính'})).toHaveValue('');
 expect(api.decide).not.toHaveBeenCalled();
});

test('API gender error focuses the field without losing data; signed historical terms are not rewritten',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,warnings:[]}}),save:jest.fn().mockRejectedValue({status:422,code:'VALIDATION_FAILED',fields:{gender:'INVALID_GENDER'}})};
 const editor=render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(await screen.findByRole('alert')).toHaveFocus();
 fireEvent.click(screen.getByRole('link',{name:'Giới tính',exact:true}));
 expect(screen.getByLabelText('Giới tính')).toHaveFocus();
 expect(screen.getByLabelText('Người đại diện ký')).toHaveValue(terms.representativeName);
 editor.unmount();
 render(<EmploymentContractEditor application={application} api={{get:jest.fn().mockResolvedValue({current:{id:'b'.repeat(24),terms:{...terms,gender:'Name'},state:'SIGNED',revision:1},history:[]})}}/>);
 expect(await screen.findByRole('button',{name:'In hợp đồng / Lưu PDF'})).toBeEnabled();
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 expect(screen.getAllByText(/Giới tính: Name/).length).toBeGreaterThan(0);
});

test('adjusted effective date is visible without rewriting signed printable terms', async () => {
  const doc = {id:'b'.repeat(24), terms:{...terms,effectiveOn:'2026-11-13'},reference:'HDLD-SYNTHETIC',revision:1,termsHash:'c'.repeat(64),state:'ACTIVATED'};
  const api = {get:jest.fn().mockResolvedValue({current:doc,history:[],recordedContract:{version:2,effectiveOn:'2026-11-12'}})};
  render(<EmploymentContractEditor application={{...application,state:'APPROVED'}} api={api}/>);
  expect(await screen.findByText(/Ngày hiệu lực đã điều chỉnh trên hệ thống: 2026-11-12/)).toBeVisible();
  expect(screen.getAllByText(/13\/11\/2026/).length).toBeGreaterThan(0);
});

test('contract form uses noValidate with custom Vietnamese errors and no native required/min/max attributes', async () => {
  const api = {
    get: jest.fn().mockResolvedValue({
      current: null,
      history: [],
      prefill: { terms: { ...terms, signingPlace: '', effectiveOn: '', workplaceRegion: undefined }, sources: {}, warnings: [] }
    }),
    save: jest.fn()
  };
  const { container } = render(<EmploymentContractEditor application={application} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));
  const form = container.querySelector('form');
  expect(form).toHaveAttribute('novalidate');
  expect(form.querySelectorAll('[required], [min], [max]')).toHaveLength(0);
  expect(screen.getByText('Lấy theo chính sách lương đã duyệt cho loại hợp đồng, không nhập tay. Muốn đổi mức lương, cập nhật chính sách lương rồi soạn lại hợp đồng.')).toBeVisible();
  expect(screen.queryByText(/GBR-31/)).not.toBeInTheDocument();

  // Empty required fields (text, date, select, term months) -> MSG01
  fireEvent.submit(form);
  const summary = await screen.findByRole('alert');
  expect(summary).toHaveTextContent('Thời hạn (tháng): Trường này là bắt buộc.');
  expect(summary).toHaveTextContent('Địa điểm ký: Trường này là bắt buộc.');
  expect(summary).toHaveTextContent('Ngày bắt đầu hiệu lực: Trường này là bắt buộc.');
  expect(summary).toHaveTextContent('Vùng lương nơi hoạt động: Trường này là bắt buộc.');
  expect(screen.queryByText(/Vui lòng bổ sung thông tin/)).not.toBeInTheDocument();
  expect(api.save).not.toHaveBeenCalled();

  // Whitespace-only input counts as empty -> MSG01
  fireEvent.change(screen.getByLabelText('Địa điểm ký'), { target: { value: '   ' } });
  fireEvent.change(screen.getByLabelText('Ngày bắt đầu hiệu lực'), { target: { value: '2026-12-15' } });
  fireEvent.change(screen.getByLabelText('Vùng lương nơi hoạt động'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'), { target: { value: '12' } });
  fireEvent.submit(form);
  expect(await screen.findByRole('alert')).toHaveTextContent('Địa điểm ký: Trường này là bắt buộc.');
  expect(document.getElementById('contract-error-signingPlace')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.save).not.toHaveBeenCalled();

  // Out-of-range term months (0, -2, 1.5, 37) -> Vietnamese range message
  fireEvent.change(screen.getByLabelText('Địa điểm ký'), { target: { value: 'Hà Nội' } });
  for (const invalidMonths of ['0', '-2', '1.5', '37']) {
    fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'), { target: { value: invalidMonths } });
    fireEvent.submit(form);
    expect(await screen.findByRole('alert')).toHaveTextContent('Thời hạn (tháng): Thời hạn hợp đồng phải từ 1 đến 36 tháng.');
    expect(document.getElementById('contract-error-endsOn')).toHaveTextContent('Thời hạn hợp đồng phải từ 1 đến 36 tháng.');
  }
  expect(api.save).not.toHaveBeenCalled();
});

test('signed verification form uses noValidate and shows MSG01 without native required attributes', async () => {
  const doc = { id: 'b'.repeat(24), terms, reference: 'HDLD-SYNTHETIC', employeeCode: 'NV-SYNTHETIC', revision: 1, termsHash: 'c'.repeat(64), templateVersion: 'PWC-VN-LABOUR-2026-11-05-v2', state: 'ISSUED' };
  const api = { get: jest.fn().mockResolvedValue({ current: doc, history: [] }), decide: jest.fn() };
  const { container } = render(<EmploymentContractEditor application={application} api={api} />);
  await screen.findByRole('button', { name: 'Xác nhận hợp đồng hai bên đã ký' });
  const form = container.querySelector('form');
  expect(form).toHaveAttribute('novalidate');
  expect(form.querySelectorAll('[required], [min], [max]')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Vị trí lưu bản gốc / hồ sơ ký'), { target: { value: '   ' } });
  fireEvent.submit(form);
  expect(await screen.findByRole('alert')).toHaveTextContent('Ngày hai bên đã ký: Trường này là bắt buộc.');
  expect(screen.getByRole('alert')).toHaveTextContent('Vị trí lưu bản gốc: Trường này là bắt buộc.');
  expect(document.getElementById('contract-error-archiveReference')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.decide).not.toHaveBeenCalled();
});

test('EmploymentContractPrint formats all dates as dd/mm/yyyy, localizes schedule/salary, removes double dots, and preserves replacement/footer lines', () => {
  const doc = {
    reference: 'HDLD-2026-000001-02',
    employeeCode: 'NV-2026-000001',
    replacesReference: 'HDLD-2026-000001',
    templateVersion: 'PWC-VN-LABOUR-2026-11-05-v2',
    revision: 2,
    termsHash: 'a'.repeat(64),
    state: 'ISSUED',
    terms: {
      ...terms,
      dateOfBirth: '1996-05-15',
      identityIssuedOn: '2022-03-10',
      effectiveOn: '2026-12-15',
      endsOn: '2027-12-15',
      plannedSigningOn: '2026-12-08',
      termType: 'FIXED',
      employmentType: 'PART_TIME',
      workScheduleMode: 'SELF_REGISTERED',
      minimumWeeklyMinutes: 1200,
      monthlyBaseVnd: 3000000,
      monthlyAllowanceVnd: 500000,
      payMethod: 'Chuyển khoản vào tài khoản do người lao động đăng ký; bên sử dụng lao động chịu phí mở tài khoản và chuyển lương theo luật.',
      paySchedule: 'Ngày 15 hàng tháng.',
      employerAddress: 'Số 18 Nguyễn Trãi, Hà Nội.',
      authorityBasis: 'Giấy chứng nhận đăng ký doanh nghiệp.'
    }
  };
  const { container, rerender } = render(<EmploymentContractPrint document={doc} />);
  const text = container.textContent;
  expect(text).toContain('Ngày sinh: 15/05/1996.');
  expect(text).toContain('cấp ngày 10/03/2022');
  expect(text).toContain('từ 15/12/2026 đến trước ngày 15/12/2027');
  expect(text).toContain('ngày 08/12/2026.');
  expect(text).toContain('20 giờ/tuần (không trọn thời gian)');
  expect(text).not.toContain('part time');
  expect(text).not.toContain('full time');
  expect(text).not.toContain('(GROSS)');
  expect(text).not.toContain('..');
  expect(text).toContain('chuyển lương theo luật. Kỳ trả: hằng tháng.');
  expect(text).toContain('Hợp đồng này thay thế hợp đồng số HDLD-2026-000001 kể từ ngày hiệu lực ghi tại Điều 1.');
  expect(container.querySelector('footer')).toHaveTextContent(`Mẫu PWC-VN-LABOUR-2026-11-05-v2 · Bản 2 · Đối chiếu: ${'a'.repeat(64)}`);

  rerender(<EmploymentContractPrint document={{ ...doc, terms: { ...doc.terms, employmentType: 'FULL_TIME', minimumWeeklyMinutes: 2400 } }} />);
  expect(container.textContent).toContain('40 giờ/tuần (toàn thời gian)');
  expect(container.textContent).not.toContain('full time');
});
