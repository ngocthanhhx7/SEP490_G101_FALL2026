import { SERVICE_TASK_LIMITS } from '../constants/service-tasks.js';
import { AppError } from '../utils/app-error.js';
import { isMedicationTask } from '../utils/medication-task.js';

export function parseServiceTasks(value = []) {
  if (!Array.isArray(value) || value.length > SERVICE_TASK_LIMITS.maxTasks) {
    throw new AppError(422, 'VALIDATION_FAILED', `Tối đa ${SERVICE_TASK_LIMITS.maxTasks} việc trong mỗi buổi.`);
  }
  return value.map((row, index) => {
    const field = `tasks.${index}.label`;
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).some(key => !['label', 'required'].includes(key))
      || typeof row.label !== 'string' || !row.label.trim()
      || row.label.trim().length > SERVICE_TASK_LIMITS.labelMax || typeof row.required !== 'boolean') {
      throw new AppError(422, 'VALIDATION_FAILED', 'Việc trong mỗi buổi không hợp lệ.', {
        fieldErrors: { [field]: typeof row?.label === 'string' && !row.label.trim()
          ? 'Vui lòng nhập thông tin này.' : `Nhập tên việc từ 1 đến ${SERVICE_TASK_LIMITS.labelMax} ký tự và chọn trạng thái bắt buộc hợp lệ.` }
      });
    }
    const label = row.label.trim();
    if (isMedicationTask(label)) {
      throw new AppError(422, 'MEDICATION_TASK_NOT_ALLOWED', 'Không được thêm việc cho thú cưng dùng thuốc.', {
        fieldErrors: { [field]: 'Không được thêm việc cho thú cưng dùng thuốc.' }
      });
    }
    return { label, required: row.required };
  });
}
