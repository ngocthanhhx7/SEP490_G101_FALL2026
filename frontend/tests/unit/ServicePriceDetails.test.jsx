import { render, screen } from '@testing-library/react';
import { ServicePriceDetails } from '../../src/pages/public/ServicePriceDetails.jsx';

const pricing = {
  rules: [
    { label: 'Cân nặng', bps: 1000, flatVnd: 0, group: 'WEIGHT', when: { species: 'DOG', minWeightKg: 5, maxWeightKg: 15, maxWeightInclusive: true } },
    { label: 'Lông dài', bps: 2000, flatVnd: 5000, group: 'COAT_SKIN', when: { traitCode: 'long-coat' } }
  ],
  groupStrategy: 'MAX', maxSurchargeBps: 13500, comboPerVisitBps: 100, comboMaxBps: 1000,
  groomingSizes: [{ species: 'DOG', minKg: 5, maxKg: 15, minInclusive: true, maxInclusive: true, amountVnd: 110000 }]
};
const tierRates = [{ code: 'MEMBER', discountBps: 0 }, { code: 'SILVER', discountBps: 300 }, { code: 'GOLD', discountBps: 500 }];
test('home details display approved surcharge conditions, multi-visit and tier rates', () => {
  render(<ServicePriceDetails service={{ pricingDetails: { approvedPricing: pricing, tierRates } }} generalBooking grooming={false} />);
  expect(screen.getByText('Chó · Từ 5 đến 15 kg')).toBeVisible();
  expect(screen.getByText('+10%')).toBeVisible();
  expect(screen.getByText(/\+20% và \+5\.000/)).toBeVisible();
  expect(screen.getByText('1% / buổi')).toBeVisible();
  expect(screen.getByText('10%')).toBeVisible();
  expect(screen.getByText('5%')).toBeVisible();
  expect(screen.getByText(/lịch chăm sóc tại cửa hàng chưa thanh toán đủ/)).toBeVisible();
  expect(screen.queryByText('Giá tại cửa hàng theo kích thước thú cưng')).not.toBeInTheDocument();
});
test('shop details show size prices, pickup fee and payment without home combo', () => {
  render(<ServicePriceDetails service={{ details: { locations: ['FACILITY'] },
    pricingDetails: { approvedPricing: pricing, tierRates, pickupConfigured: false,
      pickupFees: { maxKm: 5, tiers: [{ fromKm: 0, toKm: 5, feeVnd: 40000 }] } } }} grooming generalBooking={false} />);
  expect(screen.getByText(/110\.000/)).toBeVisible();
  expect(screen.getByText(/40\.000/)).toBeVisible();
  expect(screen.getByText(/thanh toán tại cửa hàng khi nhận lại/)).toBeVisible();
  expect(screen.getByText(/Hiện chưa thể đặt đón/)).toBeVisible();
  expect(screen.queryByText('Giảm giá nhiều buổi')).not.toBeInTheDocument();
});
test('missing pricing does not invent discounts or pickup fees', () => {
  render(<ServicePriceDetails service={{ details: { locations: ['FACILITY'] } }} grooming generalBooking />);
  expect(screen.getByText(/Chưa có bảng phụ phí/)).toBeVisible();
  expect(screen.getByText(/Chưa có bảng ưu đãi hạng/)).toBeVisible();
  expect(screen.getByText(/Chưa có bảng phí theo khoảng cách/)).toBeVisible();
  expect(screen.queryByText('1% / buổi')).not.toBeInTheDocument();
});

test('null facilityAddress shows unpublished address without inventing a place or changing approved prices', () => {
  render(<ServicePriceDetails service={{ details: { locations: ['FACILITY'] },
    pricingDetails: { approvedPricing: pricing, tierRates, facilityAddress: null, pickupConfigured: false,
      pickupFees: { maxKm: 5, tiers: [{ fromKm: 0, toKm: 5, feeVnd: 40000 }] } } }} grooming generalBooking={false} />);
  expect(screen.getByText('Cửa hàng: Địa chỉ chưa được công bố.')).toBeVisible();
  expect(screen.queryByText(/FPT University Hà Nội/)).not.toBeInTheDocument();
  expect(screen.getByText(/110\.000/)).toBeVisible();
  expect(screen.getByText(/40\.000/)).toBeVisible();
  expect(screen.getByText('3%')).toBeVisible();
  expect(screen.getByText('5%')).toBeVisible();
});

test('configured facility address is displayed from the API', () => {
  const address = 'Địa chỉ cửa hàng mẫu từ API';
  render(<ServicePriceDetails service={{ details: { locations: ['FACILITY'] },
    pricingDetails: { approvedPricing: pricing, facilityAddress: address } }} grooming generalBooking={false} />);
  expect(screen.getByText(`Cửa hàng: ${address}.`)).toBeVisible();
  expect(screen.queryByText(/Địa chỉ chưa được công bố/)).not.toBeInTheDocument();
});

test('SDP-03 switches heading to Ưu đãi đặt lịch when 1 visit already reaches combo max cap', () => {
  const capped = { ...pricing, comboPerVisitBps: 1000, comboMaxBps: 1000 };
  render(<ServicePriceDetails service={{ pricingDetails: { approvedPricing: capped, tierRates } }} generalBooking grooming={false} />);
  expect(screen.getByRole('heading', { name: 'Ưu đãi đặt lịch' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Giảm giá nhiều buổi' })).not.toBeInTheDocument();
});
