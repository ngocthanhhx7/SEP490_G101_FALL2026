import { act, renderHook } from '@testing-library/react';
import { usePetCreation } from '../../src/hooks/usePetCreation.js';
import { newCustomerPet } from '../../src/utils/customer-pet-profile.js';

test('an auth denial after a lost create acknowledgement never rotates its key/body',async()=>{
  const api={save:jest.fn().mockRejectedValueOnce({code:'NETWORK_ERROR'}).mockRejectedValueOnce({status:401}).mockResolvedValue({data:{id:'a'.repeat(24),version:0}})},onSaved=jest.fn();
  const {result}=renderHook(()=>usePetCreation({api,photoApi:{},onSaved}));
  const draft={...newCustomerPet(),name:'Mây',breedCode:'dog-test',weightKg:'4'};
  await act(()=>result.current.save(draft,null));expect(result.current.state).toBe('pending');
  await act(()=>result.current.save(draft,null));expect(result.current.state).toBe('pending');
  await act(()=>result.current.save({...draft,name:'Different draft'},null));
  expect(api.save.mock.calls[0]).toEqual(api.save.mock.calls[1]);expect(api.save.mock.calls[0]).toEqual(api.save.mock.calls[2]);expect(onSaved).toHaveBeenCalledTimes(1);
});

test('failed photo metadata read can defer the photo because no photo write was attempted',async()=>{
  const api={save:jest.fn().mockResolvedValue({data:{id:'a'.repeat(24),version:0}})},photoApi={get:jest.fn().mockRejectedValue({status:503}),save:jest.fn()},onSaved=jest.fn();
  const {result}=renderHook(()=>usePetCreation({api,photoApi,onSaved}));
  const draft={...newCustomerPet(),name:'Mây',breedCode:'dog-test',weightKg:'4'};
  await act(()=>result.current.save(draft,new window.File(['x'],'pet.jpg',{type:'image/jpeg'})));
  expect(result.current.state).toBe('error');expect(photoApi.save).not.toHaveBeenCalled();
  act(()=>result.current.finishWithoutPhoto());expect(onSaved).toHaveBeenCalledWith({id:'a'.repeat(24),version:0},false);expect(api.save).toHaveBeenCalledTimes(1);
});

test('uploads optional vaccination book photo separately without overwriting pet avatar or duplicating pet on retry', async () => {
  const petId = 'a'.repeat(24);
  const api = { save: jest.fn().mockResolvedValue({ data: { id: petId, version: 0 } }) };
  const photoApi = {
    get: jest.fn().mockResolvedValue({ data: { present: false, version: 0 } }),
    save: jest.fn()
      .mockResolvedValueOnce({ data: { present: true, version: 1 } })
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce({ data: { present: true, version: 1 } })
  };
  const onSaved = jest.fn();
  const { result } = renderHook(() => usePetCreation({ api, photoApi, onSaved }));
  const draft = { ...newCustomerPet(), name: 'Mây', breedCode: 'dog-test', weightKg: '4' };
  const avatarFile = new window.File(['avatar'], 'pet.jpg', { type: 'image/jpeg' });
  const vaccFile = new window.File(['vacc'], 'vacc.jpg', { type: 'image/jpeg' });

  await act(() => result.current.save(draft, avatarFile, vaccFile));
  expect(result.current.state).toBe('pending');
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(photoApi.save).toHaveBeenNthCalledWith(1, `/avatars/pets/${petId}`, expect.objectContaining({ file: avatarFile }));
  expect(photoApi.save).toHaveBeenNthCalledWith(2, `/avatars/pets/${petId}/vaccination-book`, expect.objectContaining({ file: vaccFile }));

  await act(() => result.current.save(draft, avatarFile, vaccFile));
  expect(result.current.state).toBe('done');
  expect(api.save).toHaveBeenCalledTimes(1);
  expect(photoApi.save).toHaveBeenCalledTimes(3);
  expect(photoApi.save.mock.calls[2]).toEqual(photoApi.save.mock.calls[1]);
  expect(onSaved).toHaveBeenCalledWith({ id: petId, version: 0 }, true);
});

test('resets unconfirmed state after avatar upload succeeds so a 422 on vaccination book photo becomes error instead of pending', async () => {
  const petId = 'b'.repeat(24);
  const api = { save: jest.fn().mockResolvedValue({ data: { id: petId, version: 0 } }) };
  const photoApi = {
    get: jest.fn().mockResolvedValue({ data: { present: false, version: 0 } }),
    save: jest.fn()
      .mockRejectedValueOnce({ status: 504 })
      .mockResolvedValueOnce({ data: { present: true, version: 1 } })
      .mockRejectedValueOnce({ status: 422 })
  };
  const onSaved = jest.fn();
  const { result } = renderHook(() => usePetCreation({ api, photoApi, onSaved }));
  const draft = { ...newCustomerPet(), name: 'Mây', breedCode: 'dog-test', weightKg: '4' };
  const avatarFile = new window.File(['avatar'], 'pet.jpg', { type: 'image/jpeg' });
  const vaccFile = new window.File(['vacc'], 'vacc.jpg', { type: 'image/jpeg' });

  await act(() => result.current.save(draft, avatarFile, vaccFile));
  expect(result.current.state).toBe('pending');

  await act(() => result.current.save(draft, avatarFile, vaccFile));
  expect(result.current.state).toBe('error');

  act(() => result.current.finishWithoutPhoto());
  expect(onSaved).toHaveBeenCalledWith({ id: petId, version: 0 }, false);
});
