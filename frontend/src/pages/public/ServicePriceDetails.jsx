import { formatVnd } from '../../utils/product-format.js';

const speciesNames = { DOG: 'Chó', CAT: 'Mèo' };
const groupNames = { WEIGHT: 'Cân nặng', COAT_SKIN: 'Lông và da', BEHAVIOUR_HEALTH: 'Hành vi và sức khỏe' };
const tierNames = { MEMBER: 'Member', SILVER: 'Silver', GOLD: 'Gold' };
const percent = bps => (bps / 100).toLocaleString('vi-VN') + '%';
const number = value => value.toLocaleString('vi-VN');
const rangeLabel = (min, max, minInclusive, maxInclusive) => {
  if (typeof min === 'number' && max === min) return number(min) + ' kg';
  if (max === null || max === undefined) return min === 0 || min === undefined ? 'Mọi cân nặng' : (minInclusive ? 'Từ ' : 'Trên ') + number(min) + ' kg';
  if (min === null || min === undefined || min === 0) return (maxInclusive ? 'Đến ' : 'Dưới ') + number(max) + ' kg';
  return (minInclusive ? 'Từ ' : 'Trên ') + number(min) + (maxInclusive ? ' đến ' : ' đến dưới ') + number(max) + ' kg';
};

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
function PriceRows({ rows }) {
  return <dl className="pwc-detail-price-rows">
    {rows.map(({ label, value, note }, index) => <div key={index}>
      <dt>{label}{note && <small>{note}</small>}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}
function TierRates({ rates }) {
  return <div className="pwc-detail-price-group">
    <h3>Ưu đãi theo hạng khách hàng</h3>
    {rates ? <PriceRows rows={rates.map(row => ({ label: tierNames[row.code], value: percent(row.discountBps) }))} />
      : <p>Chưa có bảng ưu đãi hạng được phê duyệt để hiển thị.</p>}
    <p>Hệ thống tự áp dụng ưu đãi theo hạng và điều kiện của khách hàng khi báo giá. Khách còn lịch spa chưa thanh toán đủ hoặc chỉ được thanh toán trước khi mua hàng không được hưởng ưu đãi trong thời gian bị hạn chế.</p>
  </div>;
}
function VisitRates({ pricing }) {
  const weight = pricing.rules.filter(rule => !rule.when.traitCode && (rule.when.minWeightKg !== undefined || rule.when.maxWeightKg !== undefined));
  const traits = pricing.rules.filter(rule => rule.when.traitCode);
  const groups = [...new Set(traits.map(rule => rule.group))];
  return <div className="pwc-detail-price-group">
    <h3>Phụ phí theo cân nặng</h3>
    {weight.length ? <PriceRows rows={weight.map(rule => ({ label: conditions(rule.when) || rule.label, value: surcharge(rule) }))} />
      : <p>Không có mức phụ phí cân nặng riêng trong bảng giá này.</p>}
    {weight.length > 0 && <p>Chỉ áp dụng quy tắc phù hợp với cân nặng và loại thú cưng.</p>}
    <h3>Phụ phí theo đặc điểm thú cưng</h3>
    {groups.length ? groups.map(group => <div key={group ?? 'ungrouped'} className="pwc-detail-trait-group">
      <h4>{groupNames[group] ?? (group ? 'Nhóm ' + group : 'Đặc điểm khác')}</h4>
      <PriceRows rows={traits.filter(rule => rule.group === group).map(rule => ({
        label: rule.label, note: conditions(rule.when), value: surcharge(rule)
      }))} />
    </div>) : <p>Không có mức phụ phí đặc điểm riêng trong bảng giá này.</p>}
    {pricing.groupStrategy === 'MAX' && <p>Trong mỗi nhóm đặc điểm chỉ áp dụng mức phụ phí cao nhất; các nhóm khác nhau được cộng. Nếu vượt giới hạn phụ phí {percent(pricing.maxSurchargeBps)} hoặc thiếu quy tắc giá, vui lòng liên hệ Paw World để được hỗ trợ báo giá.</p>}
    {pricing.groupStrategy !== 'MAX' && <p>Nếu các quy tắc phụ phí xung đột hoặc vượt giới hạn {percent(pricing.maxSurchargeBps)}, hệ thống không tự báo giá.</p>}
    <h3>Giảm giá nhiều buổi</h3>
    <PriceRows rows={[
      { label: 'Mức giảm theo số buổi', value: percent(pricing.comboPerVisitBps) + ' / buổi' },
      { label: 'Mức giảm tối đa', value: percent(pricing.comboMaxBps) }
    ]} />
    <p>Tính trên tổng giá cơ bản của các buổi trong cùng một booking cho một thú cưng, không tính trên phụ phí.</p>
  </div>;
}

export function ServicePriceDetails({ service, grooming, generalBooking }) {
  const details = service.pricingDetails;
  const pricing = details?.approvedPricing;
  const facility = service.details?.locations?.includes('FACILITY');
  return <>
    {!pricing && <p role="status">Chưa có bảng phụ phí và ưu đãi chi tiết được phê duyệt để hiển thị.</p>}
    {generalBooking && pricing && <VisitRates pricing={pricing} />}
    {grooming && <div className="pwc-detail-price-group">
      <h3>Giá tại cửa hàng theo kích thước thú cưng</h3>
      {pricing?.groomingSizes?.length ? <PriceRows rows={pricing.groomingSizes.map(size => ({
        label: speciesNames[size.species] + ' · ' + rangeLabel(size.minKg, size.maxKg, size.minInclusive, size.maxInclusive),
        value: size.amountVnd === null ? 'Cần báo giá' : formatVnd(size.amountVnd)
      }))} /> : <p>Giá theo kích thước được xác định khi chọn thú cưng; chưa có bảng giá kích thước có thể hiển thị riêng.</p>}
      <p>Giá trên chưa gồm ưu đãi hạng và khoản phát sinh được khách hàng đồng ý. Nếu tình trạng thực tế của bé khác thông tin đã trả lời, nhân viên trao đổi phụ phí khi tiếp nhận; không tự cộng khoản chưa được khách đồng ý.</p>
      <p>Đối với lịch đặt grooming trực tuyến, thanh toán tại cửa hàng khi nhận lại thú cưng.</p>
    </div>}
    <TierRates rates={details?.tierRates} />
    {facility && <div className="pwc-detail-price-group">
      <h3>Địa điểm và đón, trả tận nhà</h3>
      <p>Cửa hàng: {details?.facilityAddress?.trim() || 'Địa chỉ chưa được công bố'}.</p>
      <p>Phí đón và trả tính theo khoảng cách đường đi từ cửa hàng tới địa chỉ đã chọn, gồm cả hai chiều và không áp dụng ưu đãi hạng.</p>
      {details?.pickupFees ? <PriceRows rows={details.pickupFees.tiers.map((row, index) => ({
        label: (index === 0 ? 'Từ ' : 'Trên ') + number(row.fromKm) + ' đến ' + number(row.toKm) + ' km',
        value: formatVnd(row.feeVnd)
      }))} /> : <p>Chưa có bảng phí theo khoảng cách được thiết lập.</p>}
      {!details?.pickupConfigured && <p>Hiện chưa thể đặt đón, trả tận nhà do chưa đủ cấu hình phí hoặc bản đồ.</p>}
      {details?.pickupConfigured && <p>Đón, trả tùy chọn trong phạm vi {number(details.pickupFees.maxKm)} km và khi hệ thống xác định được khoảng cách.</p>}
    </div>}
  </>;
}
