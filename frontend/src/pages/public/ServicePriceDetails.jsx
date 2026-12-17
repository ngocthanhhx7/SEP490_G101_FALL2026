import { Info, MapPin } from 'lucide-react';
import { PwcServiceIcon } from '../../components/ui/PwcServiceIcon.jsx';
import { formatVnd } from '../../utils/product-format.js';
import { comboDiscountLabel } from '../../utils/pricing-labels.js';

const speciesNames = { DOG: 'Chó', CAT: 'Mèo' };
const groupNames = { WEIGHT: 'Cân nặng', COAT_SKIN: 'Lông và da', BEHAVIOUR_HEALTH: 'Hành vi và sức khỏe' };
const groupIcons = { WEIGHT: 'surcharge-weight', COAT_SKIN: 'surcharge-coat', BEHAVIOUR_HEALTH: 'surcharge-health' };
const tierNames = { MEMBER: 'Member', SILVER: 'Silver', GOLD: 'Gold' };
const percent = bps => (bps / 100).toLocaleString('vi-VN') + '%';
const number = value => value.toLocaleString('vi-VN');
const rangeLabel = (min, max, minInclusive, maxInclusive) => {
  if (typeof min === 'number' && max === min) return number(min) + ' kg';
  if (max === null || max === undefined) return min === 0 || min === undefined ? 'Mọi cân nặng' : (minInclusive ? 'Từ ' : 'Trên ') + number(min) + ' kg';
  if (min === null || min === undefined || min === 0) return (maxInclusive ? 'Đến ' : 'Dưới ') + number(max) + ' kg';
  return (minInclusive ? 'Từ ' : 'Trên ') + number(min) + (maxInclusive ? ' đến ' : ' đến dưới ') + number(max) + ' kg';
};

function sizeIconFor(species, minKg, maxKg) {
  if (species === 'CAT') return 'cat-sm';
  const weight = maxKg ?? minKg ?? 0;
  if (weight > 20 || (minKg ?? 0) >= 20) return 'dog-lg';
  if (weight > 8 || (minKg ?? 0) >= 5) return 'dog-md';
  return 'dog-sm';
}

function surcharge(rule) {
  const parts = [];
  if (rule.bps) parts.push('+' + percent(rule.bps));
  if (rule.flatVnd) parts.push('+' + formatVnd(rule.flatVnd));
  return parts.join(' và ') || 'Không phụ phí';
}
function conditions(when) {
  return [speciesNames[when.species], when.minWeightKg !== undefined || when.maxWeightKg !== undefined
    ? rangeLabel(when.minWeightKg, when.maxWeightKg, !when.minWeightExclusive, when.maxWeightInclusive) : null,
    when.breedCodes?.length ? 'Giống áp dụng: ' + when.breedCodes.join(', ') : null].filter(Boolean).join(' · ');
}
function PriceRows({ rows, grid = false }) {
  return <dl className={'pwc-detail-price-rows' + (grid ? ' pwc-detail-price-rows--grid' : '')}>
    {rows.map(({ label, value, note, icon }, index) => <div key={index} className={icon ? 'has-visual-icon' : undefined}>
      <dt>
        {icon && <span className="pwc-price-row-icon" aria-hidden="true"><PwcServiceIcon name={icon} size={26} /></span>}
        <span>{label}{note && <small>{note}</small>}</span>
      </dt>
      <dd>{value}</dd>
    </div>)}
  </dl>;
}
function GroupHeading({ icon, children }) {
  return (
    <h3 className="pwc-price-group-heading">
      <span className="pwc-price-group-icon" aria-hidden="true"><PwcServiceIcon name={icon} size={22} /></span>
      <span>{children}</span>
    </h3>
  );
}
function TierRates({ rates }) {
  return <div className="pwc-detail-price-group pwc-price-card">
    <GroupHeading icon="tier-gold">Ưu đãi theo hạng khách hàng</GroupHeading>
    {rates ? (
      <div className="pwc-tier-badges-grid">
        {rates.map(row => (
          <div key={row.code} className={'pwc-tier-badge-card pwc-tier-badge-card--' + row.code.toLowerCase()}>
            <PwcServiceIcon name={'tier-' + row.code.toLowerCase()} size={32} />
            <div>
              <span className="pwc-tier-name">{tierNames[row.code]}</span>
              <strong className="pwc-tier-value">{percent(row.discountBps)}</strong>
            </div>
          </div>
        ))}
      </div>
    ) : <p>Chưa có bảng ưu đãi hạng được phê duyệt để hiển thị.</p>}
    <p className="pwc-price-footnote">Hệ thống tự áp dụng ưu đãi theo hạng và điều kiện của khách hàng khi báo giá. Khách còn lịch chăm sóc tại cửa hàng chưa thanh toán đủ hoặc chỉ được thanh toán trước khi mua hàng không được hưởng ưu đãi trong thời gian bị hạn chế.</p>
  </div>;
}
function VisitRates({ pricing }) {
  const weight = pricing.rules.filter(rule => !rule.when.traitCode && (rule.when.minWeightKg !== undefined || rule.when.maxWeightKg !== undefined));
  const traits = pricing.rules.filter(rule => rule.when.traitCode);
  const groups = [...new Set(traits.map(rule => rule.group))];
  const incrementalCombo = pricing.comboPerVisitBps > 0 && pricing.comboPerVisitBps < pricing.comboMaxBps;
  const comboHeading = comboDiscountLabel({ comboPerVisitBps: pricing.comboPerVisitBps, comboMaxBps: pricing.comboMaxBps });
  return <>
    <div className="pwc-detail-price-group pwc-price-card">
      <GroupHeading icon="surcharge-weight">Phụ phí theo cân nặng</GroupHeading>
      {weight.length ? <PriceRows grid rows={weight.map(rule => ({
        label: conditions(rule.when) || rule.label,
        value: surcharge(rule),
        icon: sizeIconFor(rule.when.species, rule.when.minWeightKg, rule.when.maxWeightKg)
      }))} />
        : <p>Không có mức phụ phí cân nặng riêng trong bảng giá này.</p>}
      {weight.length > 0 && <p className="pwc-price-footnote">Chỉ áp dụng quy tắc phù hợp với cân nặng và loại thú cưng.</p>}
    </div>
    <div className="pwc-detail-price-group pwc-price-card">
      <GroupHeading icon="surcharge-coat">Phụ phí theo đặc điểm thú cưng</GroupHeading>
      {groups.length ? <div className="pwc-trait-groups-grid">
        {groups.map(group => {
          const iconName = groupIcons[group] ?? 'default-paw';
          return <div key={group ?? 'ungrouped'} className="pwc-detail-trait-group">
            <h4><PwcServiceIcon name={iconName} size={20} /><span>{groupNames[group] ?? (group ? 'Nhóm ' + group : 'Đặc điểm khác')}</span></h4>
            <PriceRows rows={traits.filter(rule => rule.group === group).map(rule => ({
              label: rule.label, note: conditions(rule.when), value: surcharge(rule)
            }))} />
          </div>;
        })}
      </div> : <p>Không có mức phụ phí đặc điểm riêng trong bảng giá này.</p>}
      {pricing.groupStrategy === 'MAX' && <p className="pwc-price-rule-note"><Info size={16} aria-hidden="true" /><span>Trong mỗi nhóm đặc điểm chỉ áp dụng mức phụ phí cao nhất; các nhóm khác nhau được cộng. Nếu vượt giới hạn phụ phí {percent(pricing.maxSurchargeBps)} hoặc thiếu quy tắc giá, vui lòng liên hệ Paw World để được hỗ trợ báo giá.</span></p>}
      {pricing.groupStrategy !== 'MAX' && <p className="pwc-price-rule-note"><Info size={16} aria-hidden="true" /><span>Nếu các quy tắc phụ phí xung đột hoặc vượt giới hạn {percent(pricing.maxSurchargeBps)}, hệ thống không tự báo giá.</span></p>}
    </div>
    <div className="pwc-detail-price-group pwc-price-card">
      <GroupHeading icon="combo-badge">{comboHeading}</GroupHeading>
      <PriceRows grid rows={[
        { label: 'Mức giảm theo số buổi', value: percent(pricing.comboPerVisitBps) + ' / buổi' },
        { label: 'Mức giảm tối đa', value: percent(pricing.comboMaxBps) }
      ]} />
      {incrementalCombo && (
        <div className="pwc-combo-samples" aria-label="Ví dụ mức giảm theo số buổi">
          {[1, 3, 5].map(visits => (
            <span key={visits} className="pwc-combo-sample-chip">
              {visits} buổi: -{percent(Math.min(visits * pricing.comboPerVisitBps, pricing.comboMaxBps))}
            </span>
          ))}
        </div>
      )}
      <p className="pwc-price-footnote">Tính trên tổng giá cơ bản của các buổi trong cùng một booking cho một thú cưng, không tính trên phụ phí.</p>
    </div>
  </>;
}

export function ServicePriceDetails({ service, grooming, generalBooking }) {
  const details = service.pricingDetails;
  const pricing = details?.approvedPricing;
  const facility = service.details?.locations?.includes('FACILITY');
  return <div className="pwc-price-details-stack">
    {!pricing && <p role="status" className="pwc-price-empty-notice">Chưa có bảng phụ phí và ưu đãi chi tiết được phê duyệt để hiển thị.</p>}
    {generalBooking && pricing && <VisitRates pricing={pricing} />}
    {grooming && <div className="pwc-detail-price-group pwc-price-card">
      <GroupHeading icon="surcharge-weight">Giá tại cửa hàng theo kích thước thú cưng</GroupHeading>
      {pricing?.groomingSizes?.length ? <PriceRows grid rows={pricing.groomingSizes.map(size => ({
        label: speciesNames[size.species] + ' · ' + rangeLabel(size.minKg, size.maxKg, size.minInclusive, size.maxInclusive),
        value: size.amountVnd === null ? 'Cần báo giá' : formatVnd(size.amountVnd),
        icon: sizeIconFor(size.species, size.minKg, size.maxKg)
      }))} /> : <p>Giá theo kích thước được xác định khi chọn thú cưng; chưa có bảng giá kích thước có thể hiển thị riêng.</p>}
      <p className="pwc-price-footnote">Giá trên chưa gồm ưu đãi hạng và khoản phát sinh được khách hàng đồng ý. Nếu tình trạng thực tế của bé khác thông tin đã trả lời, nhân viên trao đổi phụ phí khi tiếp nhận; không tự cộng khoản chưa được khách đồng ý.</p>
      <p className="pwc-price-footnote">Đối với lịch đặt grooming trực tuyến, thanh toán tại cửa hàng khi nhận lại thú cưng.</p>
    </div>}
    <TierRates rates={details?.tierRates} />
    {facility && <div className="pwc-detail-price-group pwc-price-card">
      <GroupHeading icon="pickup-route">Địa điểm và đón, trả tận nhà</GroupHeading>
      <p className="pwc-price-location"><MapPin size={16} aria-hidden="true" /><span>Cửa hàng: {details?.facilityAddress?.trim() || 'Địa chỉ chưa được công bố'}.</span></p>
      <p className="pwc-price-footnote">Phí đón và trả tính theo khoảng cách đường đi từ cửa hàng tới địa chỉ đã chọn, gồm cả hai chiều và không áp dụng ưu đãi hạng.</p>
      {details?.pickupFees ? <PriceRows grid rows={details.pickupFees.tiers.map((row, index) => ({
        label: (index === 0 ? 'Từ ' : 'Trên ') + number(row.fromKm) + ' đến ' + number(row.toKm) + ' km',
        value: formatVnd(row.feeVnd),
        icon: 'pickup-route'
      }))} /> : <p>Chưa có bảng phí theo khoảng cách được thiết lập.</p>}
      {!details?.pickupConfigured && <p className="pwc-price-footnote">Hiện chưa thể đặt đón, trả tận nhà do chưa đủ cấu hình phí hoặc bản đồ.</p>}
      {details?.pickupConfigured && <p className="pwc-price-footnote">Đón, trả tùy chọn trong phạm vi {number(details.pickupFees.maxKm)} km và khi hệ thống xác định được khoảng cách.</p>}
    </div>}
  </div>;
}
