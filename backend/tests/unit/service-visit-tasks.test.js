import { afterAll, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { serviceVersionModel } from '../../src/models/service-version.model.js';
import { extractVisitCareInstructions, additionalCareChecklist } from '../../src/services/care/visit-care-instructions.service.js';
import { parseVisitCareInstructionsInput } from '../../src/validators/visit-care-instructions.validator.js';

const connection = mongoose.createConnection();
const ServiceVersion = serviceVersionModel(connection);
afterAll(async () => connection.close());

test('UC-44 việc trong phiên bản dịch vụ bất biến cả khi sửa thuộc tính con', () => {
  const tasks = [{ taskId: 'service-task-1', label: 'Chải lông', required: false }];
  const version = ServiceVersion.hydrate({ _id: new mongoose.Types.ObjectId(), tasks });
  version.tasks[0].taskId = 'service-task-99';
  version.tasks[0].label = 'Nhãn bị đổi';
  version.tasks[0].required = true;
  expect(version.tasks.map(task => task.toObject())).toEqual(tasks);
  version.tasks = [];
  expect(version.tasks.map(task => task.toObject())).toEqual(tasks);
});

test('UC-44 đọc phiên bản cũ không có tasks như danh sách rỗng', () => {
  const version = ServiceVersion.hydrate({ _id: new mongoose.Types.ObjectId() });
  expect(version.tasks).toEqual([]);
});

test('UC-44 đọc việc khoá lấy bản sao gốc kể cả checklist và care instructions bị ghi nhãn khác', () => {
  const visit = {
    snapshots: {
      serviceTasks: [{ itemId: 'service-task-1', label: 'Chơi bóng', required: false }],
      checklistItems: [{ itemId: 'service-task-1', label: 'Nhãn mới', required: true }],
      checklistItemIds: ['service-task-1']
    },
    careInstructions: { tasks: [{ itemId: 'service-task-1', label: 'Nhãn khách gửi', required: true },
      { itemId: 'custom-task-1', label: 'Lau đồ chơi', required: true }] }
  };
  expect(extractVisitCareInstructions(visit).tasks).toEqual([
    { itemId: 'service-task-1', label: 'Chơi bóng', required: false, locked: true },
    { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc', required: true, locked: true },
    { itemId: 'custom-task-1', label: 'Lau đồ chơi', required: false, locked: false }
  ]);
  expect(additionalCareChecklist(visit)).toEqual([{ itemId: 'custom-task-1', label: 'Lau đồ chơi', required: false }]);
});

test.each(['Cho uống thuốc', 'cho uong thuoc', 'Give medication after feeding'])('UC-44 vẫn chặn việc khách yêu cầu dùng thuốc: %s', label => {
  expect(() => parseVisitCareInstructionsInput({ pets: [], tasks: [{ label, required: false }] }))
    .toThrow(expect.objectContaining({ status: 422, code: 'MEDICATION_TASK_NOT_ALLOWED' }));
});

test.each(['service-scope', 'service-task-1', 'pet-condition'])('UC-44 validator để service kiểm tra mã khoá %s và khôi phục nhãn', itemId => {
  expect(parseVisitCareInstructionsInput({ pets: [], tasks: [{ itemId, label: 'Cho uống thuốc', required: false }] }).tasks)
    .toEqual([{ itemId, label: 'Cho uống thuốc', required: false }]);
});
