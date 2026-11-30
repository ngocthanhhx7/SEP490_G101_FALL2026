import { useId, useState } from 'react';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import {
  createBlankField,
  WORKFLOW_LIMITS
} from '../../../utils/service-workflow-validation.js';

export function WorkflowFieldEditor({ fields, inputType, locked, onChange }) {
  const [expandedId, setExpandedId] = useState(null);
  const baseId = useId();
  const atLimit = fields.length >= WORKFLOW_LIMITS.maxFields;

  const updateField = (fieldIndex, patch) => {
    onChange(fields.map((field, index) => (index === fieldIndex ? { ...field, ...patch } : field)));
  };

  const addField = () => {
    if (atLimit || locked) return;
    const created = createBlankField();
    onChange([...fields, created]);
    setExpandedId(created.fieldId);
  };

  const removeField = (fieldIndex) => {
    const removed = fields[fieldIndex];
    onChange(fields.filter((_, index) => index !== fieldIndex));
    if (expandedId === removed?.fieldId) {
      setExpandedId(null);
    }
  };

  return (
    <section className="swb-section" aria-label="Các trường cần ghi nhận">
      <div className="swb-section-header">
        <div>
          <h4>Các trường cần ghi nhận</h4>
          <p className="swb-section-desc">
            {inputType === 'CHECKLIST'
              ? 'Mục kiểm tra hoặc giá trị Pet Sitter cần xác nhận trong danh sách việc.'
              : 'Các trường dữ liệu có cấu trúc Pet Sitter cần điền tại bước này.'}
          </p>
        </div>
        <div className="swb-section-tools">
          <span className="swb-counter pwc-numeric">
            {fields.length}/{WORKFLOW_LIMITS.maxFields} trường
          </span>
          <Button variant="secondary" disabled={locked || atLimit} onClick={addField}>
            <Plus size={15} aria-hidden="true" />
            Thêm trường
          </Button>
        </div>
      </div>

      {fields.length === 0 ? (
        <p className="swb-inline-error">
          Cần ít nhất 1 trường dữ liệu cho bước {inputType === 'CHECKLIST' ? 'Danh sách việc' : 'Dữ liệu có cấu trúc'} khi áp dụng.
        </p>
      ) : (
        <div className="swb-card-stack">
          {fields.map((field, fieldIndex) => {
            const isExpanded = expandedId === field.fieldId;
            const labelInvalid = !field.label?.trim();
            const min = Number(field.min);
            const max = Number(field.max);
            const rangeInvalid =
              field.type === 'NUMBER' &&
              (!Number.isFinite(min) || !Number.isFinite(max) || min > max || Math.abs(min) > 1e6 || Math.abs(max) > 1e6);
            const hasIssue = labelInvalid || rangeInvalid;

            const labelId = `${baseId}-label-${field.fieldId}`;
            const typeId = `${baseId}-type-${field.fieldId}`;
            const minId = `${baseId}-min-${field.fieldId}`;
            const maxId = `${baseId}-max-${field.fieldId}`;
            const reqId = `${baseId}-req-${field.fieldId}`;

            return (
              <div
                key={field.fieldId}
                className={`swb-subcard ${isExpanded ? 'is-expanded' : ''} ${hasIssue ? 'has-issue' : ''}`}
              >
                <div className="swb-subcard-head">
                  <div className="swb-subcard-title-group">
                    <span className="swb-subcard-icon" aria-hidden="true">
                      <ListChecks size={17} />
                    </span>
                    <div>
                      <strong className="swb-subcard-title">
                        {field.label?.trim() || `Trường ${fieldIndex + 1}`}
                      </strong>
                      <p className="swb-subcard-meta pwc-numeric">
                        {field.type === 'NUMBER' ? `Số (${min}–${max})` : 'Văn bản'}
                        {field.required ? ' · Bắt buộc' : ' · Tùy chọn'}
                        {hasIssue ? ' · Cần kiểm tra' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="swb-subcard-actions">
                    <Button
                      variant="ghost"
                      disabled={locked}
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(isExpanded ? null : field.fieldId)}
                    >
                      {isExpanded ? 'Thu gọn' : 'Chỉnh sửa'}
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="swb-subcard-body">
                    <div className="swb-two-col">
                      <div className="swb-field">
                        <label htmlFor={labelId}>Nhãn trường</label>
                        <input
                          id={labelId}
                          maxLength={120}
                          disabled={locked}
                          value={field.label}
                          placeholder="Ví dụ: Cân nặng ghi nhận (kg)"
                          onChange={(event) => updateField(fieldIndex, { label: event.target.value })}
                        />
                        {labelInvalid && <p className="swb-inline-error">Nhập nhãn trường (bắt buộc).</p>}
                      </div>

                      <div className="swb-field">
                        <label htmlFor={typeId}>Kiểu dữ liệu</label>
                        <select
                          id={typeId}
                          disabled={locked}
                          value={field.type}
                          onChange={(event) => updateField(fieldIndex, {
                            type: event.target.value,
                            ...(event.target.value === 'TEXT' ? { min: 0, max: 1000 } : {})
                          })}
                        >
                          <option value="TEXT">Văn bản</option>
                          <option value="NUMBER">Số</option>
                        </select>
                      </div>
                    </div>

                    {field.type === 'NUMBER' && (
                      <div className="swb-two-col">
                        <div className="swb-field">
                          <label htmlFor={minId}>Giá trị nhỏ nhất</label>
                          <input
                            id={minId}
                            type="number"
                            disabled={locked}
                            value={field.min}
                            onChange={(event) => updateField(fieldIndex, { min: Number(event.target.value) })}
                          />
                        </div>
                        <div className="swb-field">
                          <label htmlFor={maxId}>Giá trị lớn nhất</label>
                          <input
                            id={maxId}
                            type="number"
                            disabled={locked}
                            value={field.max}
                            onChange={(event) => updateField(fieldIndex, { max: Number(event.target.value) })}
                          />
                        </div>
                      </div>
                    )}

                    {rangeInvalid && (
                      <p className="swb-inline-error" role="alert">
                        Giá trị nhỏ nhất không được lớn hơn giá trị lớn nhất (trong khoảng ±1.000.000).
                      </p>
                    )}

                    <label className="swb-checkbox-row" htmlFor={reqId}>
                      <input
                        id={reqId}
                        type="checkbox"
                        disabled={locked}
                        checked={Boolean(field.required)}
                        onChange={(event) => updateField(fieldIndex, { required: event.target.checked })}
                      />
                      <span>Trường bắt buộc</span>
                    </label>

                    <div className="swb-subcard-footer">
                      <Button variant="ghost" disabled={locked} onClick={() => removeField(fieldIndex)}>
                        <Trash2 size={15} aria-hidden="true" />
                        Xóa trường
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
