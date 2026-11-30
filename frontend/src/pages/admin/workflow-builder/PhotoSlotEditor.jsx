import { useId, useState } from 'react';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import {
  createBlankPhotoSlot,
  WORKFLOW_LIMITS
} from '../../../utils/service-workflow-validation.js';

export function PhotoSlotEditor({ photoSlots, locked, onChange }) {
  const [expandedId, setExpandedId] = useState(null);
  const baseId = useId();
  const atLimit = photoSlots.length >= WORKFLOW_LIMITS.maxPhotoSlots;

  const updateSlot = (slotIndex, patch) => {
    onChange(photoSlots.map((slot, index) => (index === slotIndex ? { ...slot, ...patch } : slot)));
  };

  const addSlot = () => {
    if (atLimit || locked) return;
    const created = createBlankPhotoSlot();
    onChange([...photoSlots, created]);
    setExpandedId(created.photoSlotId);
  };

  const removeSlot = (slotIndex) => {
    const removed = photoSlots[slotIndex];
    onChange(photoSlots.filter((_, index) => index !== slotIndex));
    if (expandedId === removed?.photoSlotId) {
      setExpandedId(null);
    }
  };

  return (
    <section className="swb-section" aria-label="Ảnh cần chụp">
      <div className="swb-section-header">
        <div>
          <h4>Ảnh cần chụp</h4>
          <p className="swb-section-desc">Cấu hình bằng chứng ảnh cho bước thực hiện.</p>
        </div>
        <div className="swb-section-tools">
          <span className="swb-counter pwc-numeric">
            {photoSlots.length}/{WORKFLOW_LIMITS.maxPhotoSlots} vị trí
          </span>
          <Button variant="secondary" disabled={locked || atLimit} onClick={addSlot}>
            <Plus size={15} aria-hidden="true" />
            Thêm vị trí ảnh
          </Button>
        </div>
      </div>

      {photoSlots.length === 0 ? (
        <p className="swb-empty-inline">Chưa có vị trí ảnh nào cho bước này.</p>
      ) : (
        <div className="swb-card-stack">
          {photoSlots.map((slot, slotIndex) => {
            const isExpanded = expandedId === slot.photoSlotId;
            const minPhotos = Number(slot.minPhotos ?? 0);
            const maxPhotos = Number(slot.maxPhotos ?? 1);
            const countInvalid = minPhotos > maxPhotos;
            const titleInvalid = !slot.title?.trim();
            const hasIssue = countInvalid || titleInvalid;

            const titleInputId = `${baseId}-title-${slot.photoSlotId}`;
            const instrInputId = `${baseId}-instr-${slot.photoSlotId}`;
            const minSelectId = `${baseId}-min-${slot.photoSlotId}`;
            const maxSelectId = `${baseId}-max-${slot.photoSlotId}`;

            return (
              <div
                key={slot.photoSlotId}
                className={`swb-subcard ${isExpanded ? 'is-expanded' : ''} ${hasIssue ? 'has-issue' : ''}`}
              >
                <div className="swb-subcard-head">
                  <div className="swb-subcard-title-group">
                    <span className="swb-subcard-icon" aria-hidden="true">
                      <Camera size={17} />
                    </span>
                    <div>
                      <strong className="swb-subcard-title">
                        {slot.title?.trim() || `Vị trí ảnh ${slotIndex + 1}`}
                      </strong>
                      <p className="swb-subcard-meta pwc-numeric">
                        {minPhotos}–{maxPhotos} ảnh · Vị trí {slotIndex + 1}
                        {hasIssue ? ' · Cần kiểm tra' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="swb-subcard-actions">
                    <Button
                      variant="ghost"
                      disabled={locked}
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(isExpanded ? null : slot.photoSlotId)}
                    >
                      {isExpanded ? 'Thu gọn' : 'Chỉnh sửa'}
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="swb-subcard-body">
                    <div className="swb-field">
                      <label htmlFor={titleInputId}>Tên vị trí ảnh</label>
                      <input
                        id={titleInputId}
                        maxLength={120}
                        disabled={locked}
                        value={slot.title}
                        placeholder="Ví dụ: Tình trạng thú cưng"
                        onChange={(event) => updateSlot(slotIndex, { title: event.target.value })}
                      />
                      {titleInvalid && <p className="swb-inline-error">Nhập tên vị trí ảnh (bắt buộc).</p>}
                    </div>

                    <div className="swb-field">
                      <label htmlFor={instrInputId}>Góc chụp / Hướng dẫn</label>
                      <textarea
                        id={instrInputId}
                        rows={2}
                        maxLength={1000}
                        disabled={locked}
                        value={slot.instructions}
                        placeholder="Mô tả góc chụp, ánh sáng hoặc lưu ý an toàn cho Pet Sitter"
                        onChange={(event) => updateSlot(slotIndex, { instructions: event.target.value })}
                      />
                    </div>

                    <div className="swb-two-col">
                      <div className="swb-field">
                        <label htmlFor={minSelectId}>Số ảnh tối thiểu</label>
                        <select
                          id={minSelectId}
                          disabled={locked}
                          value={minPhotos}
                          onChange={(event) => updateSlot(slotIndex, { minPhotos: Number(event.target.value) })}
                        >
                          {[0, 1, 2, 3].map((count) => (
                            <option key={count} value={count}>
                              {count} ảnh
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="swb-field">
                        <label htmlFor={maxSelectId}>Số ảnh tối đa</label>
                        <select
                          id={maxSelectId}
                          disabled={locked}
                          value={maxPhotos}
                          onChange={(event) => updateSlot(slotIndex, { maxPhotos: Number(event.target.value) })}
                        >
                          {[1, 2, 3].map((count) => (
                            <option key={count} value={count}>
                              {count} ảnh
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {countInvalid ? (
                      <p className="swb-inline-error" role="alert">
                        Số ảnh tối thiểu không được vượt quá số ảnh tối đa.
                      </p>
                    ) : (
                      <p className="swb-field-hint pwc-numeric">
                        Pet Sitter cần ghi nhận từ {minPhotos} đến {maxPhotos} ảnh tại vị trí này, theo các yêu cầu của bước.
                      </p>
                    )}

                    <div className="swb-subcard-footer">
                      <Button variant="ghost" disabled={locked} onClick={() => removeSlot(slotIndex)}>
                        <Trash2 size={15} aria-hidden="true" />
                        Xóa vị trí ảnh {slotIndex + 1}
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
