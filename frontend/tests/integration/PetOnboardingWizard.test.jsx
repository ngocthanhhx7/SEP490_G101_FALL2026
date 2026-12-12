import { beforeAll, beforeEach } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { PetOnboardingWizard } from '../../src/pages/customer/PetOnboardingWizard.jsx';
import { newCustomerPet } from '../../src/utils/customer-pet-profile.js';
const id = 'b'.repeat(24);
const catalog = {
  breeds: [
    { code: 'dog-test', species: 'DOG', name: 'Chó mẫu' },
    { code: 'cat-test', species: 'CAT', name: 'Mèo mẫu' }
  ],
  traits: [{ code: 'SHY', species: ['DOG', 'CAT'], label: 'Cần làm quen chậm', explanation: 'Cho bé thời gian làm quen.' }]
};
const session = { resolve: async () => ({status:'authenticated',user:{id:'a'.repeat(24),roles:['CUSTOMER']}}) };
beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open',''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  URL.createObjectURL = jest.fn(() => 'blob:synthetic-photo'); URL.revokeObjectURL = jest.fn();
});
beforeEach(() => { URL.createObjectURL.mockClear(); URL.revokeObjectURL.mockClear(); });
async function setup(overrides = {}) {
  const props = { api: {save:jest.fn().mockResolvedValue({data:{id,version:0}})}, photoApi:{get:jest.fn().mockResolvedValue({data:{version:0,present:false}}),save:jest.fn().mockResolvedValue({data:{version:1,present:true}})},
    onClose:jest.fn(),onSaved:jest.fn(),prepareImage:jest.fn(async file => file),...overrides };
  function Host() { const [draft,change] = useState(newCustomerPet()); return <PetOnboardingWizard {...props} draft={draft} change={change} catalog={catalog} />; }
  let view;
  await act(async () => { view = render(<MemoryRouter><SessionProvider adapter={session}><Host /></SessionProvider></MemoryRouter>); await Promise.resolve(); });
  return { ...props, view };
}
const next = () => fireEvent.click(screen.getByRole('button',{name:'Tiếp theo'}));
function identity() { fireEvent.change(screen.getByLabelText(/Tên thú cưng/),{target:{value:'Mây'}});fireEvent.click(screen.getByRole('button',{name:'Bé gái'}));next(); }
function restToHealth() {
  fireEvent.change(screen.getByLabelText(/Giống/),{target:{value:'dog-test'}}); next();
  fireEvent.change(screen.getByLabelText(/Cân nặng/),{target:{value:'4.5'}});next();
  fireEvent.click(screen.getByRole('button',{name:/Cần làm quen chậm/}));next();next();
}
test('photo is asked after name/sex; review creates pet once and retries uncertain photo with its same key',async()=>{
  const photoApi={get:jest.fn().mockResolvedValue({data:{version:0,present:false}}),save:jest.fn().mockRejectedValueOnce({status:503}).mockResolvedValue({data:{version:1,present:true}})};
  const x=await setup({photoApi});identity();
  expect(screen.getByRole('heading',{name:'Cho chúng mình ngắm Mây nhé!'})).toBeVisible();
  const file=new window.File(['synthetic'],'pet.png',{type:'image/png'});
  fireEvent.change(screen.getByLabelText('Ảnh thú cưng'),{target:{files:[file]}});
  await screen.findByAltText('Xem trước ảnh Mây');
  expect(x.api.save).not.toHaveBeenCalled();expect(photoApi.save).not.toHaveBeenCalled();next();restToHealth();
  fireEvent.click(screen.getByRole('button',{name:/Bổ sung sau nhé/}));next();
  fireEvent.click(screen.getByRole('checkbox',{name:/Mình đã xem lại thông tin của bé/}));
  fireEvent.click(screen.getByRole('button',{name:'Lưu hồ sơ của bé'}));
  await screen.findByText(/Hồ sơ đã được lưu; ảnh chưa có xác nhận/);
  expect(x.api.save).toHaveBeenCalledTimes(1);expect(x.onSaved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Thử lại cùng yêu cầu'}));
  await waitFor(()=>expect(x.onSaved).toHaveBeenCalledWith({id,version:0},true));
  expect(x.api.save).toHaveBeenCalledTimes(1);expect(photoApi.get).toHaveBeenCalledTimes(1);
  expect(photoApi.save.mock.calls[1]).toEqual(photoApi.save.mock.calls[0]);
  expect(x.api.save.mock.calls[0][2]).toMatchObject({name:'Mây',sex:'FEMALE',traits:['SHY'],careNeedsConfirmed:true,careProfile:{health:{status:'NOT_PROVIDED'}}});
  x.view.unmount();expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic-photo');
});
test('zero-year age requires a positive month and care fields omit the defer status',async()=>{
  await setup();await screen.findByRole('heading',{name:'Chào bạn nhỏ! Bé tên là gì?'});identity();fireEvent.click(screen.getByRole('button',{name:'Để ảnh sau, tiếp tục'}));
  await screen.findByRole('heading',{name:/thuộc giống nào/});fireEvent.change(screen.getByLabelText(/Giống/),{target:{value:'dog-test'}});
  fireEvent.change(screen.getByLabelText('Số năm tuổi'),{target:{value:'0'}});fireEvent.change(screen.getByLabelText('Số tháng lẻ'),{target:{value:'0'}});next();
  expect(screen.getByText('Tuổi ước tính phải ít nhất 1 tháng và không vượt quá 600 tháng.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Số tháng lẻ'),{target:{value:'1'}});next();
  expect(screen.getByLabelText(/Cân nặng/)).toBeVisible();
  fireEvent.change(screen.getByLabelText(/Cân nặng/),{target:{value:'4.5'}});next();
  expect(screen.queryByRole('option',{name:'Để bổ sung sau'})).not.toBeInTheDocument();
  expect(screen.getAllByRole('option',{name:'Tôi chưa biết'})).toHaveLength(3);
});
test('weight must be greater than zero',async()=>{
  await setup();await screen.findByRole('heading',{name:'Chào bạn nhỏ! Bé tên là gì?'});identity();fireEvent.click(screen.getByRole('button',{name:'Để ảnh sau, tiếp tục'}));
  fireEvent.change(screen.getByLabelText(/Giống/),{target:{value:'dog-test'}});next();next();
  fireEvent.change(screen.getByLabelText(/Cân nặng/),{target:{value:'0'}});next();
  expect(screen.getByText('Nhập cân nặng từ 0,1 đến 150 kg.')).toBeVisible();
  expect(screen.getByLabelText(/Cân nặng/)).toBeVisible();
});
test('known care details show inline validation when left empty',async()=>{
  await setup();await screen.findByRole('heading',{name:'Chào bạn nhỏ! Bé tên là gì?'});identity();fireEvent.click(screen.getByRole('button',{name:'Để ảnh sau, tiếp tục'}));
  fireEvent.change(screen.getByLabelText(/Giống/),{target:{value:'dog-test'}});next();next();
  fireEvent.change(screen.getByLabelText(/Cân nặng/),{target:{value:'4.5'}});next();
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Thức ăn, lượng và giờ cho ăn'),{target:{value:'KNOWN'}});
  next();expect(screen.getByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  expect(screen.getByLabelText(/Chi tiết thức ăn/)).toBeVisible();
});
test('known vaccine information shows its error below the vaccine textbox',async()=>{
  await setup();await screen.findByRole('heading',{name:'Chào bạn nhỏ! Bé tên là gì?'});identity();fireEvent.click(screen.getByRole('button',{name:'Để ảnh sau, tiếp tục'}));restToHealth();
  fireEvent.click(screen.getByRole('button',{name:/Mình sẽ tự điền/}));
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Vaccine và ngày tiêm'),{target:{value:'KNOWN'}});
  next();expect(screen.getByText('Trường này là bắt buộc.')).toHaveAttribute('role','alert');
  expect(screen.getByLabelText(/Tên vaccine 1/)).toBeVisible();
});
test('manual health supports several vaccine/date rows, unknown date and review without guessing absence of risk',async()=>{
  const x=await setup();await screen.findByRole('heading',{name:'Chào bạn nhỏ! Bé tên là gì?'});identity();fireEvent.click(screen.getByRole('button',{name:'Để ảnh sau, tiếp tục'}));restToHealth();
  fireEvent.click(screen.getByRole('button',{name:/Mình sẽ tự điền/}));
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Vaccine và ngày tiêm'),{target:{value:'KNOWN'}});
  fireEvent.change(screen.getByLabelText(/Tên vaccine 1/),{target:{value:'Dại'}});
  fireEvent.change(screen.getByLabelText('Ngày tiêm 1'),{target:{value:'2026-10-01'}});
  fireEvent.click(screen.getByRole('button',{name:'Thêm mũi tiêm'}));
  fireEvent.change(screen.getByLabelText(/Tên vaccine 2/),{target:{value:'Mũi trên sổ'}});
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Dị ứng'),{target:{value:'UNKNOWN'}});
  next();expect(screen.getByText('Vaccine và ngày tiêm').nextElementSibling).toHaveTextContent('Dại — 2026-10-01');expect(screen.getByText('Vaccine và ngày tiêm').nextElementSibling).toHaveTextContent('Mũi trên sổ — Chưa rõ ngày tiêm');
  fireEvent.click(screen.getByRole('checkbox',{name:/Mình đã xem lại thông tin của bé/}));
  fireEvent.click(screen.getByRole('button',{name:'Lưu hồ sơ của bé'}));
  await waitFor(()=>expect(x.onSaved).toHaveBeenCalled());
  expect(x.api.save.mock.calls[0][2].careProfile).toMatchObject({vaccination:{status:'KNOWN',value:'Dại — 2026-10-01\nMũi trên sổ — Chưa rõ ngày tiêm'},allergies:{status:'UNKNOWN'},health:{status:'NOT_PROVIDED'}});
  expect(x.photoApi.save).not.toHaveBeenCalled();
});
test('a known photo failure can finish saved profile and defer its photo without recreating the pet',async()=>{
  const x=await setup({photoApi:{get:jest.fn().mockResolvedValue({data:{version:2,present:true}}),save:jest.fn()}});
  identity();fireEvent.change(screen.getByLabelText('Ảnh thú cưng'),{target:{files:[new window.File(['x'],'pet.png',{type:'image/png'})]}});
  await screen.findByAltText('Xem trước ảnh Mây');next();restToHealth();fireEvent.click(screen.getByRole('button',{name:/Bổ sung sau nhé/}));next();
  fireEvent.click(screen.getByRole('checkbox',{name:/Mình đã xem lại thông tin của bé/}));
  fireEvent.click(screen.getByRole('button',{name:'Lưu hồ sơ của bé'}));
  await screen.findByText(/Hồ sơ đã được lưu nhưng ảnh chưa hoàn tất/);
  fireEvent.click(screen.getByRole('button',{name:'Cập nhật ảnh sau'}));
  expect(x.onSaved).toHaveBeenCalledWith({id,version:0},false);expect(x.api.save).toHaveBeenCalledTimes(1);expect(x.photoApi.save).not.toHaveBeenCalled();
});
test('upload health is explicit and can switch to manual entry or later without saving a draft',async()=>{
  const x=await setup();await screen.findByRole('heading',{name:'Chào bạn nhỏ! Bé tên là gì?'});identity();fireEvent.click(screen.getByRole('button',{name:'Để ảnh sau, tiếp tục'}));restToHealth();
  fireEvent.click(screen.getByRole('button',{name:/Tải sổ sức khỏe/}));
  expect(screen.getByText('Điền nhanh từ ảnh hoặc PDF sổ thú cưng').closest('details')).toHaveAttribute('open');
  fireEvent.click(screen.getByRole('button',{name:/Mình sẽ tự điền/}));
  expect(screen.getByLabelText('Tình trạng thông tin: Vaccine và ngày tiêm')).toBeVisible();
  expect(x.api.save).not.toHaveBeenCalled();
});

test.each([
  ['DOG', 'Chó', 'dog-test', 'Milo'],
  ['CAT', 'Mèo', 'cat-test', 'Miu']
])('IT-N23 / IT-FE04-UC14-01 & UC14-02 (%s): wizard uses noValidate and shows MSG01 under Name, Breed, and Weight when blank', async (_species, speciesButton, breedCode, petName) => {
  const x = await setup();
  const form = screen.getByRole('form', { name: 'Hồ sơ thú cưng từng bước' });
  expect(form).toHaveAttribute('novalidate');

  fireEvent.click(screen.getByRole('button', { name: speciesButton }));

  // Step 0: empty Name -> MSG01 under Name
  const nameInput = screen.getByLabelText(/Tên thú cưng/);
  next();
  expect(nameInput).toHaveAttribute('aria-invalid', 'true');
  expect(nameInput).toHaveAccessibleDescription(/Trường này là bắt buộc\./);
  fireEvent.change(nameInput, { target: { value: petName } });
  expect(nameInput).not.toHaveAttribute('aria-invalid', 'true');
  next();

  // Step 1: skip photo
  fireEvent.click(screen.getByRole('button', { name: 'Để ảnh sau, tiếp tục' }));

  // Step 2: empty Breed -> MSG01 under Breed
  const breedSelect = screen.getByLabelText(/Giống/);
  next();
  expect(breedSelect).toHaveAttribute('aria-invalid', 'true');
  expect(breedSelect).toHaveAccessibleDescription(/Trường này là bắt buộc\./);
  fireEvent.change(breedSelect, { target: { value: breedCode } });
  expect(breedSelect).not.toHaveAttribute('aria-invalid', 'true');
  next();

  // Step 3: empty Weight -> MSG01 under Weight
  const weightInput = screen.getByLabelText(/Cân nặng/);
  next();
  expect(weightInput).toHaveAttribute('aria-invalid', 'true');
  expect(weightInput).toHaveAccessibleDescription(/Trường này là bắt buộc\./);
  fireEvent.change(weightInput, { target: { value: '4.2' } });
  expect(weightInput).not.toHaveAttribute('aria-invalid', 'true');
  next();

  expect(screen.getByRole('heading', { name: `Điều gì khiến ${petName} thật đặc biệt?` })).toBeVisible();
  expect(x.api.save).not.toHaveBeenCalled();
});
