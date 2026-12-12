import { Info, Lock, Plus, Trash2 } from 'lucide-react';
import { Button } from '../ui/index.js';
import { resolveServiceCarePrompts } from '../../utils/service-care-prompts.js';
import './care-instructions-editor.css';

const DEFAULT_MEDICATION_PATTERN = /\b(thuốc|tiêm|uống thuốc|nhỏ mắt|nhỏ tai|bôi thuốc|medication|medicine|pill|tablet|inject|vaccine|kháng sinh)\b/iu;

export function hasMedicationNoteKeyword(value) {
  return typeof value === 'string' && DEFAULT_MEDICATION_PATTERN.test(value.trim());
}

/**
 * Reusable Care Instructions editor/viewer shared between pre-checkout (Step 1 & 3)
 * and post-booking detail/edit views. Customer-added items are strictly optional
 * notes (`required: false`) and never grant control over locked SOP checklists.
 */
export function CareInstructionsEditor({
  mode = 'draft',
  serviceName = '',
  location = 'HOME',
  hasPickup = false,
  value = { pets: [], tasks: [], homeAccessNote: '' },
  lockedTasks = [],
  onChange,
  disabled = false,
  idPrefix = 'care-editor',
  showAccessNote = true
}) {
  const prompts = resolveServiceCarePrompts(serviceName, location);
  const effectiveAccessField = hasPickup && location === 'FACILITY'
    ? { show: true, label: 'Ghi chú điểm đón & bàn giao tại nhà (tuỳ chọn)', placeholder: 'Ví dụ: Đón bé tại sảnh B, gọi trước 10 phút...' }
    : prompts.accessField;
  const readOnly = mode === 'view' || mode === 'review' || disabled;
  const pets = value?.pets ?? [];
  const customTasks = (value?.tasks ?? []).filter(task => !task.locked);
  const accessNote = value?.homeAccessNote ?? '';

  function updatePet(petId, field, nextVal) {
    if (readOnly || !onChange) return;
    onChange({
      ...value,
      pets: pets.map(pet => (String(pet.petId) === String(petId) ? { ...pet, [field]: nextVal } : pet))
    });
  }

  function addCustomTask(initialLabel = '') {
    if (readOnly || !onChange) return;
    if (lockedTasks.length + customTasks.length >= 30) return;
    onChange({
      ...value,
      tasks: [...customTasks, { itemId: null, label: initialLabel, required: false, locked: false }]
    });
  }

  function updateCustomTask(index, label) {
    if (readOnly || !onChange) return;
    onChange({
      ...value,
      tasks: customTasks.map((task, idx) => (idx === index ? { ...task, label, required: false, locked: false } : task))
    });
  }

  function removeCustomTask(index) {
    if (readOnly || !onChange) return;
    onChange({
      ...value,
      tasks: customTasks.filter((_, idx) => idx !== index)
    });
  }

  return (
    <div className="pwc-care-editor" data-mode={mode}>
      <div className="pwc-care-editor__scope-note" role="note">
        <Info size={16} aria-hidden="true" />
        <p>{prompts.scopeDisclaimer}</p>
      </div>

      {lockedTasks.length > 0 && (
        <section className="pwc-care-editor__section" aria-label="Công việc theo quy trình dịch vụ">
          <h4>Công việc theo dịch vụ</h4>
          <ul className="pwc-care-editor__locked-list">
            {lockedTasks.map((task, idx) => (
              <li key={task.itemId || idx} className="pwc-care-editor__locked-item">
                <Lock size={15} aria-hidden="true" />
                <span>{task.label}</span>
                <span className="pwc-care-editor__pill pwc-care-editor__pill--required">
                  {task.required ? 'Bắt buộc theo dịch vụ' : 'Mặc định theo dịch vụ'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pets.map(pet => (
        <section key={pet.petId} className="pwc-care-editor__pet" aria-label={`Dặn dò chăm sóc cho ${pet.name}`}>
          <h4>Dặn dò riêng cho {pet.name} <span className="pwc-care-editor__optional-tag">(không bắt buộc)</span></h4>
          {mode === 'view' ? (
            <dl className="pwc-care-editor__view-list">
              {(prompts.showFeeding || pet.feeding?.trim()) && (
                <div><dt>Cho ăn</dt><dd>{pet.feeding?.trim() || 'Không có dặn dò thêm'}</dd></div>
              )}
              {(prompts.showMedicine || pet.medicine?.trim()) && (
                <div><dt>Thông tin thuốc (tham khảo)</dt><dd>{pet.medicine?.trim() || 'Không có'}</dd></div>
              )}
              <div><dt>Hành vi &amp; lưu ý tiếp xúc</dt><dd>{pet.behavior?.trim() || 'Theo hồ sơ thú cưng'}</dd></div>
              <div><dt>{prompts.careRequirementsLabel}</dt><dd>{pet.careRequirements?.trim() || 'Không có yêu cầu bổ sung'}</dd></div>
            </dl>
          ) : (
            <div className="pwc-care-editor__fields">
              <div className="pwc-care-editor__field">
                <label htmlFor={`${idPrefix}-req-${pet.petId}`}>{prompts.careRequirementsLabel}</label>
                <textarea
                  id={`${idPrefix}-req-${pet.petId}`}
                  rows={2}
                  maxLength={1000}
                  disabled={readOnly}
                  value={pet.careRequirements ?? ''}
                  placeholder={prompts.careRequirementsPlaceholder}
                  onChange={e => updatePet(pet.petId, 'careRequirements', e.target.value)}
                />
              </div>
              {prompts.showFeeding && (
                <div className="pwc-care-editor__field">
                  <label htmlFor={`${idPrefix}-feeding-${pet.petId}`}>Cho ăn ({pet.name})</label>
                  <textarea
                    id={`${idPrefix}-feeding-${pet.petId}`}
                    rows={2}
                    maxLength={1000}
                    disabled={readOnly}
                    value={pet.feeding ?? ''}
                    placeholder="Lượng thức ăn, khung giờ hoặc loại hạt hiện dùng..."
                    onChange={e => updatePet(pet.petId, 'feeding', e.target.value)}
                  />
                </div>
              )}
              <div className="pwc-care-editor__field">
                <label htmlFor={`${idPrefix}-behavior-${pet.petId}`}>Hành vi &amp; mức độ hợp tác ({pet.name})</label>
                <textarea
                  id={`${idPrefix}-behavior-${pet.petId}`}
                  rows={2}
                  maxLength={1000}
                  disabled={readOnly}
                  value={pet.behavior ?? ''}
                  placeholder={prompts.behaviorPlaceholder}
                  onChange={e => updatePet(pet.petId, 'behavior', e.target.value)}
                />
              </div>
              {prompts.showMedicine && (
                <div className="pwc-care-editor__field">
                  <label htmlFor={`${idPrefix}-med-${pet.petId}`}>Thông tin thuốc đang dùng (chỉ tham khảo)</label>
                  <textarea
                    id={`${idPrefix}-med-${pet.petId}`}
                    rows={2}
                    maxLength={1000}
                    disabled={readOnly}
                    value={pet.medicine ?? ''}
                    placeholder="Ghi thông tin để người chăm sóc biết tình trạng sức khỏe (sitter không tự ý cho dùng thuốc)."
                    onChange={e => updatePet(pet.petId, 'medicine', e.target.value)}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      ))}

      <section className="pwc-care-editor__section" aria-label="Dặn dò bổ sung của khách hàng">
        <div className="pwc-care-editor__section-head">
          <h4>Dặn dò bổ sung cho buổi chăm sóc <span className="pwc-care-editor__optional-tag">(không bắt buộc)</span></h4>
        </div>
        {customTasks.length === 0 ? (
          <p className="pwc-care-editor__empty">Không có dặn dò bổ sung.</p>
        ) : (
          <ul className="pwc-care-editor__custom-list">
            {customTasks.map((task, idx) => {
              const medWarning = !readOnly && hasMedicationNoteKeyword(task.label);
              return (
                <li key={task.itemId || `custom-${idx}`} className="pwc-care-editor__custom-row">
                  {readOnly ? (
                    <div className="pwc-care-editor__custom-readonly">
                      <span>{task.label}</span>
                      <span className="pwc-care-editor__pill pwc-care-editor__pill--optional">Dặn dò thêm · Không bắt buộc</span>
                    </div>
                  ) : (
                    <>
                      <div className="pwc-care-editor__custom-input-wrap">
                        <label className="pwc-visually-hidden" htmlFor={`${idPrefix}-task-${idx}`}>
                          Dặn dò bổ sung {idx + 1}
                        </label>
                        <input
                          id={`${idPrefix}-task-${idx}`}
                          type="text"
                          maxLength={200}
                          value={task.label}
                          disabled={readOnly}
                          placeholder="Ví dụ: Đặt bát nước ở góc bếp..."
                          onChange={e => updateCustomTask(idx, e.target.value)}
                        />
                        {medWarning && (
                          <p className="pwc-care-editor__warn" role="alert">
                            Không thêm yêu cầu dùng thuốc vào danh sách việc. Hãy ghi ở mục Thông tin thuốc (tham khảo).
                          </p>
                        )}
                      </div>
                      <span className="pwc-care-editor__pill pwc-care-editor__pill--optional">Không bắt buộc</span>
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label={`Xoá dặn dò ${idx + 1}`}
                        onClick={() => removeCustomTask(idx)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {!readOnly && (
          <div className="pwc-care-editor__custom-actions">
            <Button
              type="button"
              variant="secondary"
              disabled={lockedTasks.length + customTasks.length >= 30}
              onClick={() => addCustomTask('')}
            >
              <Plus size={16} aria-hidden="true" /> Thêm dặn dò riêng
            </Button>
            {prompts.suggestions?.length > 0 && (
              <div className="pwc-care-editor__suggestions" aria-label="Gợi ý nhanh">
                {prompts.suggestions.map(suggestion => (
                  <button
                    key={suggestion}
                    type="button"
                    className="pwc-care-editor__chip"
                    disabled={lockedTasks.length + customTasks.length >= 30}
                    onClick={() => addCustomTask(suggestion)}
                  >
                    + {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {showAccessNote && effectiveAccessField.show && (
        <section className="pwc-care-editor__section" aria-label="Ghi chú tiếp cận địa điểm">
          {mode === 'view' ? (
            <dl className="pwc-care-editor__view-list">
              <div>
                <dt>{effectiveAccessField.label}</dt>
                <dd>{accessNote?.trim() || 'Không có ghi chú tiếp cận.'}</dd>
              </div>
            </dl>
          ) : (
            <div className="pwc-care-editor__field">
              <label htmlFor={`${idPrefix}-access-note`}>{effectiveAccessField.label}</label>
              <textarea
                id={`${idPrefix}-access-note`}
                rows={2}
                maxLength={1000}
                disabled={readOnly}
                value={accessNote}
                placeholder={effectiveAccessField.placeholder}
                onChange={e => onChange?.({ ...value, homeAccessNote: e.target.value })}
              />
              <p className="pwc-care-editor__hint">
                Bảo mật: chỉ người chăm sóc được phân công thấy thông tin vào nhà trong khung 1 giờ trước buổi chăm sóc đến khi check-out.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
