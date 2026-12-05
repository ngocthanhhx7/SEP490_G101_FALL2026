import { Link } from 'react-router-dom';
import { Button, Notice, Select } from '../ui/index.js';
import { usePickupSelection } from '../../hooks/usePickupSelection.js';
import { formatVnd } from '../../utils/product-format.js';
import { GroomingChip } from './GroomingChip.jsx';

function pickupBlockMessage(block, quote) {
  if (block === 'map') return 'Hiện chưa nhận đón tận nhà qua web. Bạn vẫn có thể mang bé đến cửa hàng.';
  if (block === 'error') return 'Hiện chưa đón tận nhà được. Vui lòng mang bé đến cửa hàng hoặc thử lại sau.';
  if (!Number.isFinite(quote?.distanceKm) || !Number.isFinite(quote.maxKm)) return 'Địa chỉ ngoài phạm vi đón.';
  const km = value => value.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
  return `Địa chỉ này cách cửa hàng ${km(quote.distanceKm)} km, quá ${km(quote.maxKm)} km. Vui lòng mang thú cưng đến cửa hàng.`;
}

export function GroomingPickupSection({ addresses, api, value, block, onChange }) {
  const { changeAddress, toggle } = usePickupSelection(api, onChange);
  const confirmed = addresses.data ?? [];
  const pickupSelected = Boolean(value) && !block;
  const distanceUnavailable = block === 'error';
  const addressLoadFailed = ['error', 'forbidden'].includes(addresses.status);
  const addressLoading = ['loading', 'pending'].includes(addresses.status);
  const pickupNotice = block && <Notice className="grooming-pickup-notice" state="warning"
    title={<span id="grooming-pickup-block">{pickupBlockMessage(block, value?.quote)}</span>}
    action={distanceUnavailable
      ? <Button variant="secondary" onClick={() => void changeAddress(value.addressId)}>Thử lại</Button>
      : block === 'exceeded' && <Button variant="secondary" onClick={() => toggle(true)}>Chọn lại địa chỉ</Button>} />;

  return <section className="grooming-card" aria-labelledby="grooming-pickup">
    <h2 id="grooming-pickup">Cách đưa bé đến cửa hàng</h2>
    <div className="grooming-pickup-modes" role="radiogroup" aria-labelledby="grooming-pickup">
      <GroomingChip type="radio" name="grooming-pickup-mode" checked={!pickupSelected} onChange={() => toggle(false)}>
        Tôi tự mang bé đến cửa hàng
      </GroomingChip>
      <GroomingChip type="radio" name="grooming-pickup-mode" checked={pickupSelected} disabled={Boolean(block)}
        describedBy={block ? 'grooming-pickup-block' : undefined} onChange={() => toggle(true)}>
        Cửa hàng đón và trả tận nhà, phí theo quãng đường
      </GroomingChip>
    </div>
    {!distanceUnavailable && pickupNotice}
    {(pickupSelected || distanceUnavailable) && <div className="grooming-pickup-details">
      <Select label="Địa chỉ đón" className="pwc-pickup-address-select" required={pickupSelected}
        value={value.addressId} disabled={!confirmed.length}
        aria-describedby={distanceUnavailable ? 'grooming-pickup-block' : undefined}
        onChange={event => void changeAddress(event.target.value)}>
        <option value="">Chọn địa chỉ</option>
        {confirmed.map(address => <option key={address.id} value={address.id}>{address.label}</option>)}
      </Select>
      {distanceUnavailable && pickupNotice}
      {addressLoading && <p role="status" className="pwc-hint">Đang tải địa chỉ…</p>}
      {addressLoadFailed && <Notice state="error" title="Chưa tải được địa chỉ"
        action={<Button variant="secondary" onClick={addresses.retry}>Thử lại</Button>} />}
      {!confirmed.length && !addressLoading && !addressLoadFailed &&
        <Button as={Link} variant="secondary" className="grooming-pickup-address-link" to="/account/addresses">Thêm địa chỉ</Button>}
      {value.status === 'loading' && <p role="status" className="pwc-hint">Đang tính khoảng cách…</p>}
      {value.status === 'ready' && <dl>
        <div><dt>Khoảng cách</dt><dd>{value.quote.distanceKm.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km</dd></div>
        <div><dt>Phí đón (cả hai chiều)</dt><dd>{formatVnd(value.quote.feeVnd)}</dd></div>
      </dl>}
    </div>}
  </section>;
}
