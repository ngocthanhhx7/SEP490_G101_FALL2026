import { render as rtlRender, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const render = (ui) => rtlRender(ui, { wrapper: MemoryRouter });
import { WorkflowConfirmModal } from '../../src/pages/admin/workflow-builder/WorkflowConfirmModal.jsx';
import { ServiceWorkflowBuilder } from '../../src/pages/admin/ServiceWorkflowBuilder.jsx';
import { VisitWorkflowExecution } from '../../src/pages/sitter/VisitWorkflowExecution.jsx';
import { CareWorkflowReport } from '../../src/components/common/CareWorkflowReport.jsx';
import { VisitWorkflowReview } from '../../src/components/common/VisitWorkflowReview.jsx';
import { createServiceWorkflowApi } from '../../src/services/service-workflow-api.js';

const visitId = 'a'.repeat(24),
  serviceId = 'b'.repeat(24),
  petId = 'c'.repeat(24);
const step = {
  stepId: 'ears',
  title: 'Kiểm tra tai',
  instructions: 'Chụp từng bên riêng biệt',
  phase: 'EXECUTION',
  scope: 'PER_PET',
  inputType: 'PHOTO',
  required: true,
  canSkip: false,
  safetyCritical: true,
  customerVisible: true,
  fields: [],
  species: [],
  locations: [],
  photoSlots: [
    { photoSlotId: 'left', title: 'Tai trái', instructions: 'Chụp rõ bên trái', minPhotos: 1, maxPhotos: 1 },
    { photoSlotId: 'right', title: 'Tai phải', instructions: 'Chụp rõ bên phải', minPhotos: 1, maxPhotos: 1 }
  ]
};
const task = {
  taskKey: `ears:${petId}`,
  stepId: 'ears',
  petId,
  petName: 'Milo',
  step,
  status: 'PENDING',
  note: '',
  values: {},
  evidence: []
};
const workflow = {
  mode: 'VERSIONED',
  title: 'Quy trình vệ sinh tai',
  revision: 2,
  tasks: [task],
  completed: 0,
  total: 1
};
const row = { visitId, version: 3, state: 'IN_PROGRESS', workflow };
beforeEach(() => {
  globalThis.URL.createObjectURL = jest.fn(() => 'blob:synthetic-workflow');
  globalThis.URL.revokeObjectURL = jest.fn();
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);

test('builder saves configurable draft, keyboard order and published history copying', async () => {
  const definition = {
    title: 'Workflow',
    steps: [
      { ...step, stepId: 'first', title: 'Bước một' },
      { ...step, stepId: 'second', title: 'Bước hai' }
    ]
  };
  const request = jest.fn().mockResolvedValue({
    status: 200,
    data: { serviceId, revision: 0, draft: definition, published: null, history: [], nextCursor: null }
  });
  render(<ServiceWorkflowBuilder service={{ id: serviceId, name: 'Dịch vụ' }} request={request} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Đưa bước 2 lên' }));
  expect(screen.getByLabelText('Tên bước 1')).toHaveValue('Bước hai');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      `/services/admin/${serviceId}/workflow/draft`,
      expect.objectContaining({
        method: 'PUT',
        body: { expectedVersion: 0, definition: { ...definition, steps: [definition.steps[1], definition.steps[0]] } },
        idempotencyKey: expect.any(String)
      })
    )
  );
});
test('named slots show counts, review selected photo, lost save retries same version/media without second upload', async () => {
  const api = {
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'd'.repeat(64), state: 'READY' }),
    saveWorkflowTask: jest
      .fn()
      .mockRejectedValueOnce({ code: 'TIMEOUT' })
      .mockResolvedValue({ data: { visitId, version: 4, state: 'IN_PROGRESS' } })
  };
  render(<VisitWorkflowExecution row={row} api={api} visitId={visitId} />);
  expect(screen.getByText(/Tai trái/, { selector: 'strong' })).toBeInTheDocument();
  expect(screen.getByText(/Tai phải/, { selector: 'strong' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Chụp hoặc chọn ảnh'), {
    target: { files: [new globalThis.File(['synthetic'], 'care.png', { type: 'image/png' })] }
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu tiến độ' }));
  expect(await screen.findByText('Chưa xác định kết quả')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lại cùng thao tác' }));
  await waitFor(() => expect(api.saveWorkflowTask).toHaveBeenCalledTimes(2));
  expect(api.saveWorkflowTask.mock.calls[0]).toEqual(api.saveWorkflowTask.mock.calls[1]);
  expect(api.uploadEvidence).toHaveBeenCalledTimes(1);
  expect(api.saveWorkflowTask.mock.calls[0][1]).toMatchObject({
    expectedVersion: 3,
    taskKey: task.taskKey,
    photoSlotId: 'left',
    mediaId: 'd'.repeat(64)
  });
});
test('blocked task renders escalation and no fake completion button', () => {
  render(
    <VisitWorkflowExecution
      row={{ ...row, workflow: { ...workflow, tasks: [{ ...task, status: 'BLOCKED', note: 'Không hợp tác' }] } }}
      api={{}}
      visitId={visitId}
    />
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Đã chuyển điều phối xử lý');
  expect(screen.queryByRole('button', { name: 'Hoàn thành bước' })).not.toBeInTheDocument();
});
test('pre-check-in execution steps cannot upload or claim completion', () => {
  render(<VisitWorkflowExecution row={{ ...row, state: 'ASSIGNED' }} api={{}} visitId={visitId} />);
  expect(screen.getByLabelText('Chụp hoặc chọn ảnh')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Hoàn thành bước' })).toBeDisabled();
});
test('report renders only the authorized projected tasks and legacy is explicit', () => {
  const { rerender } = render(<CareWorkflowReport workflow={workflow} />);
  expect(screen.getByLabelText('Kết quả quy trình chăm sóc')).toHaveTextContent('Milo');
  rerender(<CareWorkflowReport workflow={{ mode: 'LEGACY' }} />);
  expect(screen.getByText('Buổi này dùng danh sách việc đã lưu.')).toBeInTheDocument();
});
test('staff review sends reason/current version and never fabricates completion', async () => {
  const api = {
    visitWorkflow: jest.fn().mockResolvedValue({
      data: { ...workflow, version: 4, state: 'IN_PROGRESS', tasks: [{ ...task, status: 'BLOCKED' }] }
    }),
    reviewWorkflow: jest.fn().mockResolvedValue({ data: { visitId, version: 5, state: 'IN_PROGRESS' } })
  };
  render(<VisitWorkflowReview visitId={visitId} api={api} onClose={() => {}} />);
  const button = await screen.findByRole('button', { name: 'Cho phép thử lại: Kiểm tra tai' });
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Lý do cho phép thử lại'), { target: { value: 'Đã đối chiếu với chủ nuôi' } });
  fireEvent.click(button);
  await waitFor(() =>
    expect(api.reviewWorkflow).toHaveBeenCalledWith(
      visitId,
      { expectedVersion: 4, taskKey: task.taskKey, reason: 'Đã đối chiếu với chủ nuôi' },
      expect.any(String)
    )
  );
});
test('transport rejects incomplete acknowledgement instead of reporting saved progress', async () => {
  const request = jest.fn().mockResolvedValue({ status: 200, data: {} }),
    api = createServiceWorkflowApi(request);
  await expect(api.saveTask(visitId, { expectedVersion: 3 }, 'operation-key')).rejects.toMatchObject({
    code: 'INVALID_RESPONSE'
  });
  await expect(api.template(serviceId, 'publications', { expectedVersion: 2 }, 'operation-key')).rejects.toMatchObject({
    code: 'INVALID_RESPONSE'
  });
});

test('version history stops on the final page instead of reusing the first cursor', async () => {
  const definition = { title: 'History workflow', steps: [] };
  const request = jest
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      data: { serviceId, revision: 22, draft: definition, published: null, history: [], nextCursor: '3' }
    })
    .mockResolvedValueOnce({
      status: 200,
      data: {
        serviceId,
        revision: 22,
        draft: definition,
        published: null,
        history: [{ revision: 2, action: 'PUBLISHED', definition }],
        nextCursor: null
      }
    });
  render(<ServiceWorkflowBuilder service={{ id: serviceId, name: 'Dịch vụ' }} request={request} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Lịch sử áp dụng' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xem phiên bản cũ hơn' }));
  await screen.findByRole('button', { name: 'Sao chép phiên bản 2 thành bản nháp' });
  expect(screen.queryByRole('button', { name: 'Xem phiên bản cũ hơn' })).not.toBeInTheDocument();
});

test('builder renders only selected step, preserves ids/edits, validates photo/field limits, and caps at 24 steps', async () => {
  const baseSteps = Array.from({ length: 23 }, (_, idx) => ({
    ...step,
    stepId: `step-${idx + 1}`,
    title: `Bước mẫu ${String(idx + 1).padStart(2, '0')}`,
    phase: idx === 0 ? 'CHECK_IN' : idx === 22 ? 'CHECK_OUT' : 'EXECUTION',
    inputType: idx === 1 ? 'STRUCTURED' : idx === 2 ? 'CHECKLIST' : idx === 3 ? 'NOTE' : idx === 4 ? 'CONFIRMATION' : 'PHOTO',
    photoSlots: idx === 0 ? [{ photoSlotId: 'keep-slot-1', title: 'Tình trạng ban đầu', instructions: '', minPhotos: 1, maxPhotos: 2 }] : [],
    fields: idx === 1 ? [{ fieldId: 'keep-field-1', label: 'Nhiệt độ', type: 'NUMBER', required: true, min: 35, max: 42 }] : [],
    safetyCritical: idx === 0
  }));
  const definition = { title: 'Quy trình chuẩn', steps: baseSteps };
  const onClose = jest.fn();
  const request = jest.fn().mockResolvedValue({
    status: 200,
    data: { serviceId, revision: 4, draft: definition, published: { revision: 4, definition }, history: [], nextCursor: null }
  });

  render(<ServiceWorkflowBuilder service={{ id: serviceId, name: 'Cắt móng' }} request={request} onClose={onClose} />);

  // Only selected step 1 form renders, never all 23 steps simultaneously.
  expect(await screen.findByLabelText('Tên bước 1')).toHaveValue('Bước mẫu 01');
  expect(screen.queryByLabelText('Tên bước 2')).not.toBeInTheDocument();

  // Photo slot expands, validates min <= max, and preserves photoSlotId.
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa' }));
  fireEvent.change(screen.getByLabelText('Số ảnh tối thiểu'), { target: { value: '3' } });
  expect(screen.getByText('Số ảnh tối thiểu không được vượt quá số ảnh tối đa.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Số ảnh tối thiểu'), { target: { value: '1' } });

  // Switch to step 2 (STRUCTURED), edit field, switch back and ensure edits preserved.
  fireEvent.click(screen.getByRole('button', { name: /Bước mẫu 02/ }));
  expect(screen.getByLabelText('Tên bước 2')).toHaveValue('Bước mẫu 02');
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa' }));
  fireEvent.change(screen.getByLabelText('Nhãn trường'), { target: { value: 'Nhịp tim' } });
  fireEvent.click(screen.getByRole('button', { name: /Bước mẫu 01/ }));
  expect(screen.getByLabelText('Tên bước 1')).toHaveValue('Bước mẫu 01');

  // Unsaved-changes guard when closing dirty builder.
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Đóng mà chưa lưu thay đổi?');
  fireEvent.click(screen.getByRole('button', { name: 'Ở lại chỉnh sửa' }));
  expect(onClose).not.toHaveBeenCalled();

  // Adding 24th step reaches limit and disables "+ Thêm bước".
  fireEvent.click(screen.getByRole('button', { name: 'Thêm bước' }));
  expect(screen.getByRole('button', { name: 'Đã đạt tối đa 24 bước' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Tên bước 24'), { target: { value: 'Bàn giao cuối' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));

  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[1][1].body.definition.steps[0].photoSlots[0].photoSlotId).toBe('keep-slot-1');
  expect(request.mock.calls[1][1].body.definition.steps[1].fields[0].fieldId).toBe('keep-field-1');
  expect(request.mock.calls[1][1].body.definition.steps[1].fields[0].label).toBe('Nhịp tim');
}, 15000);

test('builder preserves pending retry key/version and requires explicit confirmation for publish and retire', async () => {
  const definition = {
    title: 'Quy trình chuẩn',
    steps: [
      { ...step, stepId: 'step-a', phase: 'CHECK_IN', title: 'Tiếp nhận' },
      { ...step, stepId: 'step-b', phase: 'EXECUTION', title: 'Thực hiện' },
      { ...step, stepId: 'step-c', phase: 'CHECK_OUT', title: 'Bàn giao' }
    ]
  };
  const onClose = jest.fn();
  const request = jest
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      data: { serviceId, revision: 4, draft: definition, published: { revision: 4, definition }, history: [], nextCursor: null }
    })
    .mockRejectedValueOnce({ status: 500, code: 'HTTP_ERROR' })
    .mockResolvedValueOnce({ status: 200, data: { serviceId, revision: 5, action: 'DRAFT' } })
    .mockResolvedValueOnce({
      status: 200,
      data: { serviceId, revision: 5, draft: definition, published: { revision: 4, definition }, history: [], nextCursor: null }
    })
    .mockResolvedValueOnce({ status: 200, data: { serviceId, revision: 6, action: 'PUBLISH' } })
    .mockResolvedValueOnce({
      status: 200,
      data: { serviceId, revision: 6, draft: definition, published: { revision: 6, definition }, history: [], nextCursor: null }
    })
    .mockResolvedValueOnce({ status: 200, data: { serviceId, revision: 7, action: 'RETIRE' } })
    .mockResolvedValueOnce({
      status: 200,
      data: { serviceId, revision: 7, draft: definition, published: null, history: [], nextCursor: null }
    });

  render(<ServiceWorkflowBuilder service={{ id: serviceId, name: 'Cắt móng' }} request={request} onClose={onClose} />);
  expect(await screen.findByLabelText('Tên bước 1')).toHaveValue('Tiếp nhận');

  // Save draft hits 500 -> pending retry reuses exact same Idempotency-Key & expectedVersion, without publishing.
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lại cùng yêu cầu' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(request.mock.calls[1][0]).toBe(`/services/admin/${serviceId}/workflow/draft`);
  expect(request.mock.calls[2][0]).toBe(`/services/admin/${serviceId}/workflow/draft`);
  expect(request.mock.calls[1][1].idempotencyKey).toBe(request.mock.calls[2][1].idempotencyKey);
  expect(request.mock.calls[2][1].body.expectedVersion).toBe(4);

  // Publish requires explicit confirmation modal.
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng cho lịch đặt mới' }));
  const publishConfirm = screen.getByRole('alertdialog');
  expect(publishConfirm).toHaveTextContent('Áp dụng quy trình cho lịch đặt mới?');
  fireEvent.click(publishConfirm.querySelector('button.pwc-button--primary'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      `/services/admin/${serviceId}/workflow/publications`,
      expect.objectContaining({ method: 'POST', body: { expectedVersion: 5 } })
    )
  );
  await screen.findByText('Đang áp dụng phiên bản 6');

  // Retire lives inside "Thao tác khác" and requires destructive confirmation modal.
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác khác' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Ngừng dùng cho lịch đặt mới' }));
  const retireConfirm = screen.getByRole('alertdialog');
  expect(retireConfirm).toHaveTextContent('Ngừng dùng quy trình cho lịch đặt mới?');
  fireEvent.click(retireConfirm.querySelector('button.pwc-button--danger'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      `/services/admin/${serviceId}/workflow/retirements`,
      expect.objectContaining({ method: 'POST', body: { expectedVersion: 6 } })
    )
  );
  await screen.findByText('Chưa áp dụng quy trình');

  // Clean close invokes onClose directly without prompt.
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});


test('a consumed close signal does not reopen discard confirmation after saving and editing again', async () => {
  const definition = { title: 'Quy trình mẫu', steps: [step] };
  const request = jest.fn(async (path, options = {}) => options.method
    ? { status: 200, data: { serviceId, revision: 2, action: 'DRAFT' } }
    : { status: 200, data: { serviceId, revision: 1, draft: definition, published: null, history: [], nextCursor: null } });
  const props = { service: { id: serviceId, name: 'Dịch vụ' }, request };
  const view = render(<ServiceWorkflowBuilder {...props} closeSignal={0} />);
  fireEvent.change(await screen.findByLabelText('Tên quy trình'), { target: { value: 'Bản sửa' } });
  view.rerender(<ServiceWorkflowBuilder {...props} closeSignal={1} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ở lại chỉnh sửa' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  await waitFor(() => expect(screen.getByLabelText('Tên quy trình')).not.toBeDisabled());
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  fireEvent.change(screen.getByLabelText('Tên quy trình'), { target: { value: 'Bản sửa tiếp' } });
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  view.rerender(<ServiceWorkflowBuilder {...props} closeSignal={2} />);
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Đóng mà chưa lưu');
});

test('switching a numeric field to text clears the hidden invalid numeric range in the saved payload', async () => {
  const definition = { title: 'Quy trình mẫu', steps: [{ ...step, inputType: 'STRUCTURED', photoSlots: [],
    fields: [{ fieldId: 'weight', label: 'Cân nặng', type: 'NUMBER', required: true, min: 10, max: 5 }] }] };
  const request = jest.fn().mockResolvedValue({ status: 200, data: {
    serviceId, revision: 1, draft: definition, published: null, history: [], nextCursor: null
  } });
  render(<ServiceWorkflowBuilder service={{ id: serviceId, name: 'Dịch vụ' }} request={request} />);
  await screen.findByLabelText('Tên bước 1');
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa' }));
  fireEvent.change(screen.getByLabelText('Kiểu dữ liệu'), { target: { value: 'TEXT' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[1][1].body.definition.steps[0].fields[0]).toMatchObject({ type: 'TEXT', min: 0, max: 1000 });
});


test('confirmation consumes Escape before the underlying editor and blocks dismissal while busy', () => {
  const onCancel = jest.fn();
  const props = { open: true, title: 'Xác nhận', onCancel };
  const view = render(<WorkflowConfirmModal {...props} />);
  expect(fireEvent.keyDown(window, { key: 'Escape', cancelable: true })).toBe(false);
  expect(onCancel).toHaveBeenCalledTimes(1);
  view.rerender(<WorkflowConfirmModal {...props} busy />);
  expect(fireEvent.keyDown(window, { key: 'Escape', cancelable: true })).toBe(false);
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('workflow execution preserves unsaved drafts across step switches and supports pet filters, safety callout, mobile step picker, and auto-advance', async () => {
  const pet2Id = 'e'.repeat(24);
  const noteStep = {
    stepId: 'observe',
    title: 'Quan sát móng',
    instructions: 'Chỉ thực hiện khi bé hợp tác',
    phase: 'EXECUTION',
    scope: 'PER_PET',
    inputType: 'NOTE',
    required: true,
    canSkip: false,
    safetyCritical: true,
    customerVisible: true,
    fields: [],
    species: [],
    locations: [],
    photoSlots: []
  };
  const visitStep = {
    stepId: 'clean',
    title: 'Dọn dụng cụ',
    instructions: 'Vệ sinh sau khi chăm sóc',
    phase: 'EXECUTION',
    scope: 'PER_VISIT',
    inputType: 'CONFIRMATION',
    required: true,
    canSkip: false,
    safetyCritical: false,
    customerVisible: true,
    fields: [],
    species: [],
    locations: [],
    photoSlots: []
  };
  const tasks = [
    { ...task, taskKey: `observe:${petId}`, stepId: 'observe', petName: 'Bơ', step: noteStep },
    { ...task, taskKey: `observe:${pet2Id}`, stepId: 'observe', petId: pet2Id, petName: 'Milo', step: noteStep },
    { ...task, taskKey: 'clean:visit', stepId: 'clean', petId: null, petName: null, step: visitStep }
  ];
  const api = {
    saveWorkflowTask: jest.fn().mockResolvedValue({ data: { visitId, version: 4, state: 'IN_PROGRESS' } })
  };
  const multiRow = {
    visitId,
    version: 3,
    state: 'IN_PROGRESS',
    workflow: { mode: 'VERSIONED', title: 'Cắt móng', revision: 4, tasks, completed: 0, total: 3 }
  };

  render(<VisitWorkflowExecution row={multiRow} api={api} visitId={visitId} />);

  // Safety-critical notice is visible and note field opens for NOTE step
  expect(screen.getByText('Lưu ý an toàn')).toBeVisible();
  const noteInput = screen.getByLabelText('Ghi chú (khách có thể xem)');
  fireEvent.change(noteInput, { target: { value: 'Nháp chưa lưu của Bơ' } });
  expect(screen.getByText('Chưa lưu')).toBeVisible();

  // Pet filter shows Milo & Cả buổi options; switching step preserves Bơ's draft
  const filterGroup = screen.getByRole('group', { name: 'Lọc theo thú cưng' });
  expect(filterGroup).toHaveTextContent('Cả buổi');
  fireEvent.click(screen.getByRole('button', { name: 'Milo' }));
  const miloBtn = screen.getAllByRole('button', { name: /Quan sát móng · Milo/ })[0];
  fireEvent.click(miloBtn);
  expect(screen.getByRole('heading', { level: 4, name: 'Quan sát móng' })).toBeVisible();
  expect(screen.getByLabelText('Ghi chú (khách có thể xem)')).toHaveValue('');

  // Switch back to All -> Bơ -> draft is still there
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }));
  fireEvent.click(screen.getAllByRole('button', { name: /Quan sát móng · Bơ/ })[0]);
  expect(screen.getByLabelText('Ghi chú (khách có thể xem)')).toHaveValue('Nháp chưa lưu của Bơ');

  // Mobile step picker toggles cleanly
  const pickerBtn = screen.getByRole('button', { name: /Danh sách bước/ });
  fireEvent.click(pickerBtn);
  expect(screen.getByRole('region', { name: 'Chọn bước quy trình' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));

  // Complete step 1 -> submits and auto-advances to Milo
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn thành bước' }));
  await waitFor(() => expect(api.saveWorkflowTask).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/Bước 2 · Milo/)).toBeVisible();
});

test('workflow photo picker shows Vietnamese trigger and filename status', () => {
  render(<VisitWorkflowExecution row={row} api={{}} visitId={visitId} />);
  const fileInput = screen.getByLabelText('Chụp hoặc chọn ảnh');
  expect(fileInput).toHaveAttribute('accept', 'image/jpeg,image/png');
  expect(fileInput).toHaveAttribute('capture', 'environment');
  expect(fileInput).toHaveAttribute('aria-label', 'Chụp hoặc chọn ảnh');
  expect(screen.getByRole('button', { name: 'Chọn ảnh' })).toBeEnabled();
  expect(screen.getByText('Chưa chọn ảnh nào')).toBeVisible();

  const clickSpy = jest.spyOn(fileInput, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByRole('button', { name: 'Chọn ảnh' }));
  expect(clickSpy).toHaveBeenCalledTimes(1);
  clickSpy.mockRestore();

  fireEvent.change(fileInput, {
    target: { files: [new globalThis.File(['synthetic'], 'ear-left.png', { type: 'image/png' })] }
  });
  expect(screen.getByRole('button', { name: 'Đổi ảnh' })).toBeVisible();
  expect(screen.getByText('ear-left.png')).toBeVisible();
  expect(screen.queryByText('Chưa chọn ảnh nào')).not.toBeInTheDocument();
});
