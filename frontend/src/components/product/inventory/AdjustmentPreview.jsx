import { CheckCircle2, AlertCircle } from 'lucide-react';
import { formatStockQuantity } from '../../../utils/stock-format.js';
import { formatAdjustmentDelta } from '../../../utils/stock-adjustment-format.js';
import { previewAdjustmentImpact } from '../../../utils/stock-adjustment-validation.js';

export function AdjustmentPreview({ product, type, quantity, formValid = false }) {
  if (!product) {
    return (
      <div className="pwc-inv-preview pwc-inv-preview--empty">
        <p>Chọn sản phẩm để xem trước tác động lên tồn thực tế, đang giữ và có thể bán.</p>
      </div>
    );
  }

  const impact = previewAdjustmentImpact(product, type, quantity);
  const deltaText = impact.delta === 0 ? '0' : formatAdjustmentDelta(impact.delta);
  const deltaClass = impact.delta < 0 ? 'is-negative' : impact.delta > 0 ? 'is-positive' : '';

  return (
    <section className="pwc-inv-preview" aria-label="Dự kiến sau điều chỉnh">
      <h3>Dự kiến sau điều chỉnh</h3>
      <table className="pwc-inv-preview__table">
        <thead>
          <tr>
            <th scope="col">Chỉ số</th>
            <th scope="col">Trước</th>
            <th scope="col">Thay đổi</th>
            <th scope="col">Sau</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Tồn thực tế</td>
            <td className="pwc-numeric">{formatStockQuantity(impact.stockOnHandBefore)}</td>
            <td className={`pwc-numeric ${deltaClass}`}>{deltaText}</td>
            <td className="pwc-numeric"><strong>{formatStockQuantity(impact.stockOnHandAfter)}</strong></td>
          </tr>
          <tr>
            <td>Đang giữ</td>
            <td className="pwc-numeric">{formatStockQuantity(impact.quantityHeld)}</td>
            <td className="pwc-numeric">0</td>
            <td className="pwc-numeric">{formatStockQuantity(impact.quantityHeld)}</td>
          </tr>
          <tr>
            <td>Có thể bán</td>
            <td className="pwc-numeric">{formatStockQuantity(impact.availableBefore)}</td>
            <td className={`pwc-numeric ${deltaClass}`}>{deltaText}</td>
            <td className="pwc-numeric">
              <strong className={impact.exceedsAvailable ? 'is-negative' : ''}>
                {formatStockQuantity(impact.availableAfter)}
              </strong>
            </td>
          </tr>
        </tbody>
      </table>
      {impact.exceedsAvailable ? (
        <p className="pwc-inv-preview__status is-invalid" role="status">
          <AlertCircle size={15} aria-hidden="true" />
          Số lượng giảm vượt quá tồn có thể bán ({formatStockQuantity(impact.availableBefore)}).
        </p>
      ) : impact.overflow ? (
        <p className="pwc-inv-preview__status is-invalid" role="status">
          <AlertCircle size={15} aria-hidden="true" />
          Số lượng tồn vượt giới hạn kỹ thuật cho phép.
        </p>
      ) : formValid && impact.delta !== 0 ? (
        <p className="pwc-inv-preview__status is-valid" role="status">
          <CheckCircle2 size={15} aria-hidden="true" />
          Điều kiện hợp lệ — tồn đang giữ của đơn chưa hoàn tất được giữ nguyên.
        </p>
      ) : (
        <p className="pwc-inv-preview__status">
          {!type ? 'Chọn loại điều chỉnh (Giảm tồn hoặc Tăng tồn) để tiếp tục.' : 'Nhập số lượng và chọn lý do phù hợp để lưu phiếu.'}
        </p>
      )}
    </section>
  );
}
