import { createEmploymentDocumentApi } from '../../src/services/employment-document-api.js';
import { EmploymentContractPrint } from '../../src/components/payroll/EmploymentContractPrint.jsx';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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
  const draft={sourceHash:'a'.repeat(64),breakdown:{baseVnd:10000000,payableVnd:8950000},scheduledMonthMinutes:10080,plannedPeriodMinutes:10080,paidPeriodMinutes:10080,serviceCredits:0,contract:{paySchedule:'05 next month'},warnings:[],calendar:[]};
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
  fireEvent.click(await screen.findByRole('button',{name:'Lập phiếu chờ duyệt từ bản này'}));
  fireEvent.click(await screen.findByRole('button',{name:'Kiểm tra lại cùng yêu cầu phiếu lương'}));
  await screen.findByText('Đã lập phiếu chờ duyệt từ nguồn đã kiểm tra.');
  const writes=request.mock.calls.filter(([path])=>path.endsWith('/from-sources'));expect(writes[0]).toEqual(writes[1]);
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
  expect(screen.getByLabelText('Ngày sinh')).toHaveTextContent('12/04/1990');expect(screen.getByLabelText('Ngày sinh').tagName).toBe('OUTPUT');expect(screen.getByLabelText('Người đại diện ký')).toHaveTextContent('Synthetic Admin');
  expect(screen.getByLabelText('Người đại diện ký').tagName).toBe('OUTPUT');
  fireEvent.change(screen.getByLabelText('Chế độ xét nâng lương'),{target:{value:'Edited review'}});
  expect(screen.getByLabelText('Chế độ xét nâng lương')).toHaveValue('Edited review');
  expect(screen.getByLabelText('Tên pháp lý bên Paw World Care')).toHaveTextContent('Paw World Care');
  expect(screen.getByLabelText('Tên pháp lý bên Paw World Care').tagName).toBe('OUTPUT');
  first.unmount();
  render(<EmploymentContractEditor application={application} api={{get:jest.fn().mockResolvedValue({current:{id:'b'.repeat(24),state:'DRAFT',terms,revision:1},history:[],prefill:{terms:{representativeName:'Other Admin'},warnings:[]}})}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Tạo bản sửa hợp đồng'}));
  expect(screen.getByLabelText('Người đại diện ký')).toHaveTextContent(terms.representativeName);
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
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,representativeTitle:'ADMIN'},warnings:[]}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 expect(screen.getByLabelText('Hình thức làm việc').options[1]).toHaveTextContent('Bán thời gian');
 expect(screen.queryByLabelText('Thời hạn',{exact:true})).not.toBeInTheDocument();
 expect(screen.getByLabelText('Thời hạn (tháng)')).toHaveAttribute('type','number');
 for(const [label,value] of [['Tên pháp lý bên Paw World Care','Paw World Care'],['Mã đăng ký/MST bên sử dụng lao động','123'],['Địa chỉ đăng ký','đại học fpt'],['Địa điểm ký','đại học fpt'],['Điện thoại bên sử dụng lao động',terms.employerPhone],['Chức danh đại diện','ADMIN']]){
   expect(screen.getByLabelText(label)).toHaveTextContent(value);
   expect(screen.getByLabelText(label).tagName).toBe('OUTPUT');
 }
 for(const label of ['Họ tên người lao động','Điện thoại người lao động','Email người lao động (nếu không có, ghi Không có)','Quốc tịch (mẫu cho công dân Việt Nam)'])
   expect(screen.getByLabelText(label).tagName).toBe('OUTPUT');
 for(const [label,value] of [['Email bên sử dụng lao động (nếu không có, ghi Không có)',terms.employerEmail],['Người đại diện ký',terms.representativeName],['Căn cứ thẩm quyền / ủy quyền',terms.authorityBasis],['Chức danh công việc',terms.jobTitle],['Nhiệm vụ và phạm vi chăm sóc',terms.duties]]){
   expect(screen.getByLabelText(label).tagName).toBe('OUTPUT');
   expect(screen.getByLabelText(label)).toHaveTextContent(value);
 }
 expect(screen.getByLabelText('Ngày cấp giấy tờ')).toHaveTextContent('01/01/2020');
 expect(screen.getByLabelText('Ngày ký ghi trên bản in').tagName).toBe('OUTPUT');
 expect(screen.getByLabelText('Ngày sinh')).toHaveTextContent('12/04/1990');
 expect(screen.getByLabelText('Ngày bắt đầu hiệu lực')).toHaveValue('06/11/2026');
 expect(screen.getByLabelText('Ngày bắt đầu hiệu lực')).toHaveAttribute('type','text');
 expect(screen.getByLabelText('Ngày trả lương định kỳ')).toHaveAttribute('type','text');
 expect(screen.getByLabelText('Ngày trả lương định kỳ')).toHaveValue('05/12');
 const salary=screen.getByLabelText('Lương gross theo công việc/tháng (VND)');
 expect(salary).toHaveAttribute('type','number');
 expect(salary).not.toHaveAttribute('readonly');
 fireEvent.change(salary,{target:{value:'11000000'}});
 fireEvent.change(screen.getByLabelText('Thời hạn (tháng)'),{target:{value:'2'}});
 fireEvent.change(screen.getByLabelText('Ngày trả lương định kỳ'),{target:{value:'06/12'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 await waitFor(()=>expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save.mock.calls[0][1].terms).toMatchObject({termType:'FIXED',endsOn:'2027-01-06',effectiveOn:'2026-11-06',paySchedule:'06/12',monthlyBaseVnd:11000000,employerEmail:terms.employerEmail,representativeName:terms.representativeName,authorityBasis:terms.authorityBasis,jobTitle:terms.jobTitle,duties:terms.duties});
});

test('contract workplace reference comes from the sitter registered commune',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,warnings:[]}}),save:jest.fn().mockResolvedValue({state:'DRAFT'})};
 const one=render(<EmploymentContractEditor application={{...application,workAreas:['Xã Mẫu']}} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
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

test('payment day inserts slash after DD and removes it when MM is deleted',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,paySchedule:''},warnings:[]}})};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 const input=screen.getByLabelText('Ngày trả lương định kỳ');
 fireEvent.change(input,{target:{value:'1'}});expect(input).toHaveValue('1');
 fireEvent.change(input,{target:{value:'12'}});expect(input).toHaveValue('12/');
 fireEvent.change(input,{target:{value:'12/3'}});expect(input).toHaveValue('12/3');
 fireEvent.change(input,{target:{value:'12/34'}});expect(input).toHaveValue('12/34');
 fireEvent.change(input,{target:{value:'12/3'}});expect(input).toHaveValue('12/3');
 fireEvent.change(input,{target:{value:'12/'}});expect(input).toHaveValue('12');
 fireEvent.change(input,{target:{value:'1'}});expect(input).toHaveValue('1');
 fireEvent.change(input,{target:{value:'1205'}});expect(input).toHaveValue('12/05');
});

test('missing applicant particulars and an invalid DD/MM payment date never create a draft',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms:{...terms,gender:'',residence:'',identityIssuedBy:''},warnings:[]}}),save:jest.fn()};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 fireEvent.change(screen.getByLabelText('Ngày trả lương định kỳ'),{target:{value:'31/02'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(screen.getByRole('alert')).toHaveTextContent('Ngày trả lương định kỳ');
 fireEvent.change(screen.getByLabelText('Ngày trả lương định kỳ'),{target:{value:'05/12'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(screen.getByRole('alert')).toHaveTextContent('Giới tính');
 expect(api.save).not.toHaveBeenCalled();
});

test('invalid DD/MM/YYYY effective date is rejected before saving',async()=>{
 const api={get:jest.fn().mockResolvedValue({current:null,history:[],prefill:{terms,warnings:[]}}),save:jest.fn()};
 render(<EmploymentContractEditor application={application} api={api}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Soạn hợp đồng'}));
 fireEvent.change(screen.getByLabelText('Ngày bắt đầu hiệu lực'),{target:{value:'31/02/2027'}});
 fireEvent.submit(screen.getByRole('button',{name:'Lưu bản nháp hợp đồng'}).closest('form'));
 expect(screen.getByRole('alert')).toHaveTextContent('Ngày bắt đầu hiệu lực');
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
 expect(screen.getByLabelText('Giới tính')).toHaveTextContent('Chưa có thông tin');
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
 expect(screen.getByLabelText('Người đại diện ký')).toHaveTextContent(terms.representativeName);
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
  expect(screen.getAllByText(/2026-11-13/).length).toBeGreaterThan(0);
});
