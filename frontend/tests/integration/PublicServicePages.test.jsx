import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
const guestSession = { resolve: async () => ({ status: 'guest' }) };
jest.mock('../../src/styles/public-pages.css', () => ({}), { virtual: true });
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PublicSiteLayout } from '../../src/layouts/PublicSiteLayout.jsx';
import { ServiceAreasPage } from '../../src/pages/public/ServiceAreasPage.jsx';
import { ServicePoliciesPage } from '../../src/pages/public/ServicePoliciesPage.jsx';
import { ServiceDetailsPage } from '../../src/pages/public/ServiceDetailsPage.jsx';
import { ServiceListPage } from '../../src/pages/public/ServiceListPage.jsx';

const services = [
  {
    id: 'dog-walk-1', code: 'dog-walking',
    name: 'Dắt chó đi dạo',
    description: 'Đồng hành cùng chó ngoài trời.',
    scope: 'Theo lịch đã xác nhận.',
    species: ['DOG'],
    careWorkflow: { steps: [{ phase: 'EXECUTION', title: 'Kiểm tra dây dắt',
      instructions: 'Dùng dây vừa vặn. Nguồn: https://www.gov.uk/example',
      species: ['DOG'], locations: ['OUTDOOR'] }] },
    price: { amountVnd: 50000, currency: 'VND', unitLabel: 'mỗi lượt' },
    policy: {
      version: 1,
      title: 'Chính sách dắt chó',
      body: 'Nội dung hiện hành do catalog cung cấp.',
      effectiveAt: '2026-10-01T00:00:00.000Z'
    },
    details: {
      locations: ['OUTDOOR'],
      preparation: ['Chuẩn bị dây dắt phù hợp.'],
      exclusions: ['Không bao gồm huấn luyện.'],
      faq: [
        { question: 'Cần chuẩn bị gì?', answer: 'Cung cấp lời dặn của bé.' }
      ]
    }
  },
  {
    id: 'cat-care-1', code: 'home-care',
    name: 'Ghé thăm mèo tại nhà',
    description: 'Chăm sóc mèo trong không gian quen thuộc.',
    scope: 'Theo thông tin chủ nuôi cung cấp.',
    species: ['CAT'],
    details: { locations: ['HOME'] },
    price: { amountVnd: 70000, currency: 'VND', unitLabel: 'mỗi lượt' },
    policy: {
      version: 3,
      title: 'Chính sách chăm mèo',
      body: 'Nội dung hiện hành dành cho mèo.',
      effectiveAt: '2026-10-02T00:00:00.000Z'
    }
  }
];
const catalog = { available: true, services };

test('Trang dịch vụ hiện việc đã cấu hình khi chưa có bước EXECUTION', async () => {
  const service = { ...services[1], tasks: [{ label: 'Chải lông', required: true }, { label: 'Chơi cùng bé', required: false }] };
  renderAt('/services/cat-care-1', { available: true, services: [service] });
  const tasks = await screen.findByRole('region', { name: 'Việc trong mỗi buổi' });
  expect(within(tasks).getByText('Chải lông').closest('li')).toHaveTextContent('Bắt buộc');
  expect(within(tasks).getByText('Chơi cùng bé').closest('li')).not.toHaveTextContent('Bắt buộc');
  expect(screen.getByRole('region', { name: 'Phạm vi dịch vụ và giới hạn' })).toBeVisible();
});

test('Trang dịch vụ không hiện mục việc khi dịch vụ chưa có việc', async () => {
  renderAt('/services/cat-care-1');
  expect(await screen.findByRole('region', { name: 'Phạm vi dịch vụ và giới hạn' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Việc trong mỗi buổi' })).not.toBeInTheDocument();
});

test('Trang dịch vụ không hiện việc dịch vụ cho dịch vụ chỉ làm tại cửa hàng', async () => {
  const service = { ...services[1], tasks: [{ label: 'Chải lông', required: true }], details: { ...services[1].details, locations: ['FACILITY'] } };
  renderAt('/services/cat-care-1', { available: true, services: [service] });
  expect(await screen.findByRole('region', { name: 'Phạm vi dịch vụ và giới hạn' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Việc trong mỗi buổi' })).not.toBeInTheDocument();
});

test('Trang dịch vụ dùng quy trình chăm sóc thay cho việc dịch vụ khi có bước EXECUTION', async () => {
  renderAt('/services/dog-walk-1', { available: true, services: [{ ...services[0], tasks: [{ label: 'Việc dịch vụ dự phòng', required: true }] }] });
  const workflow = await screen.findByRole('region', { name: 'Quy trình chăm sóc của dịch vụ' });
  expect(within(workflow).getByText('Kiểm tra dây dắt')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Việc trong mỗi buổi' })).not.toBeInTheDocument();
  expect(screen.queryByText('Việc dịch vụ dự phòng')).not.toBeInTheDocument();
});

test('service details show its published care steps and source separately from booking', async () => {
  renderAt('/services/dog-walk-1');
  const workflow = await screen.findByRole('region', { name: 'Quy trình chăm sóc của dịch vụ' });
  fireEvent.click(within(workflow).getByText('Kiểm tra dây dắt'));
  expect(within(workflow).getByText('Chó · Ngoài trời')).toBeVisible();
  expect(within(workflow).getByRole('link', { name: 'www.gov.uk' })).toHaveAttribute('href', 'https://www.gov.uk/example');
  expect(within(workflow).getByRole('link', { name: 'www.gov.uk' })).not.toHaveClass('pwc-action-link');
  expect(screen.getByRole('heading', { name: 'Các bước đặt lịch và theo dõi' })).toBeVisible();
});

const { HTMLDialogElement } = window;

beforeEach(() => {
  if (HTMLDialogElement?.prototype) {
    HTMLDialogElement.prototype.showModal = jest.fn(function () {
      this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = jest.fn(function () {
      this.removeAttribute('open');
    });
  }
});

function renderAt(path, catalogData = catalog) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          element={
            <SessionProvider adapter={guestSession}>
              <PublicSiteLayout />
            </SessionProvider>
          }
        >
          <Route
            path="/services"
            element={
              <ServiceListPage
                loadCatalog={() => Promise.resolve({ data: catalogData })}
              />
            }
          />
          <Route
            path="/services/:serviceId"
            element={
              <ServiceDetailsPage
                loadCatalog={() => Promise.resolve({ data: catalogData })}
              />
            }
          />
          <Route
            path="/service-areas"
            element={
              <ServiceAreasPage
                loadAreas={() =>
                  Promise.resolve({
                    data: {
                      available: true,
                      areas: [
                        {
                          id: 'test-area',
                          name: 'Khu vực kiểm thử',
                          description: 'Fixture tổng hợp.'
                        }
                      ]
                    }
                  })
                }
              />
            }
          />
          <Route
            path="/service-policies"
            element={
              <ServicePoliciesPage
                loadPolicy={async () => ({
                  data: {
                    noticeHours: 2,
                    noticeMinutes: 120,
                    maxSpanDays: 30,
                    maxVisits: 60,
                    freeCancellationHours: 24,
                    cancellationFeePercent: 30,
                    paymentWindowMinutes: 15
                  }
                })}
                loadResponsibility={async () => ({
                  data: {
                    slug: 'booking',
                    title: 'Chính sách trách nhiệm',
                    sections: [
                      {
                        heading: 'Giới hạn dịch vụ',
                        paragraphs: ['Không cho uống thuốc, không điều trị thú y và không ở lại qua đêm.']
                      }
                    ]
                  }
                })}
              />
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

test('service list filters catalog results by Vietnamese search and species', async () => {
  renderAt('/services');
  expect(
    await screen.findByRole('heading', { name: 'Dắt chó đi dạo' })
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Ghé thăm mèo tại nhà' })
  ).toBeVisible();
  expect(
    screen.getByRole('img', { name: 'Người chăm sóc dắt chó đi dạo' })
  ).toHaveAttribute('src', '/assets/figma-public/home-Image658.webp');
  expect(
    screen.getAllByRole('link', { name: 'Đặt dịch vụ' })[0]
  ).toHaveAttribute('href', '/booking/dog-walk-1');
  expect(screen.getByText('50.000 ₫')).toBeVisible();
  expect(screen.getAllByText('/ mỗi lượt')[0]).toBeVisible();

  fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm dịch vụ' }), {
    target: { value: 'dắt chó' }
  });
  expect(screen.getByRole('heading', { name: 'Dắt chó đi dạo' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Ghé thăm mèo tại nhà' })
  ).not.toBeInTheDocument();

  const sidebar = screen.getByRole('complementary', { name: 'Bộ lọc dịch vụ' });
  fireEvent.click(within(sidebar).getByRole('radio', { name: 'Mèo' }));
  const emptyHeading = screen.getByRole('heading', { name: 'Không tìm thấy dịch vụ phù hợp' });
  expect(emptyHeading).toBeVisible();
  fireEvent.click(
    within(emptyHeading.closest('.pwc-svc-state')).getByRole('button', { name: 'Xóa bộ lọc' })
  );
  expect(
    screen.getByRole('heading', { name: 'Ghé thăm mèo tại nhà' })
  ).toBeVisible();
});

test('service toolbar shows result count and sorting above grid and resets with filters', async () => {
  renderAt('/services');
  await screen.findByRole('heading', { name: 'Dắt chó đi dạo' });
  expect(screen.getByText('2 dịch vụ')).toBeVisible();
  const sort = screen.getByRole('combobox', { name: 'Sắp xếp' });
  expect(sort.closest('.pwc-svc-sidebar')).toBeNull();
  expect(sort.closest('.pwc-svc-toolbar')).not.toBeNull();
  fireEvent.change(sort, { target: { value: 'PRICE_DESC' } });
  expect(screen.getAllByRole('link', { name: 'Đặt dịch vụ' })[0]).toHaveAttribute('href', '/booking/cat-care-1');
  fireEvent.click(
    within(screen.getByLabelText('Bộ lọc đang áp dụng')).getByRole('button', { name: 'Xóa bộ lọc' })
  );
  expect(sort).toHaveValue('DEFAULT');
  expect(screen.getAllByRole('link', { name: 'Đặt dịch vụ' })[0]).toHaveAttribute('href', '/booking/dog-walk-1');
});

test('catalog query links filter published results without inventing extra services', async () => {
  renderAt('/services?q=meo');
  expect(
    await screen.findByRole('heading', { name: 'Ghé thăm mèo tại nhà' })
  ).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Dắt chó đi dạo' })
  ).not.toBeInTheDocument();
  expect(screen.getByRole('searchbox', { name: 'Tìm dịch vụ' })).toHaveValue(
    'meo'
  );
  expect(
    screen.getByRole('link', { name: 'Liên hệ PawWorld' })
  ).toHaveAttribute('href', '/contact');
});

test('service detail reads price and opens the same booking flow from both actions without extra sections', async () => {
  renderAt('/services/dog-walk-1');
  expect(
    await screen.findByRole('heading', { name: 'Dắt chó đi dạo' })
  ).toBeVisible();
  expect(screen.getAllByText(/50\.000.*mỗi lượt/).length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByRole('heading', { name: 'Chính sách dịch vụ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Tiện ích của dịch vụ' })).not.toBeInTheDocument();
  expect(screen.queryByText('Nội dung hiện hành do catalog cung cấp.')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Đường dẫn' })).not.toBeInTheDocument();
  const actions = screen.getAllByRole('link', { name: 'Đặt dịch vụ' });
  expect(actions).toHaveLength(2);
  for (const action of actions) expect(action).toHaveAttribute('href', '/booking/dog-walk-1');
  expect(screen.queryByRole('link', { name: 'Chọn dịch vụ này' })).not.toBeInTheDocument();
  expect(
    screen.getByRole('heading', { name: 'Giá và phụ phí' })
  ).toBeVisible();
  expect(screen.getByText('Không bao gồm huấn luyện.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Chủ nuôi cần chuẩn bị' })).toBeVisible();
  expect(screen.getByText('Chuẩn bị dây dắt phù hợp.')).toBeVisible();
  expect(screen.getByText('Cần chuẩn bị gì?')).toBeVisible();
});

test('service detail keeps the safety clause and current base price when old prose contains a different price', async () => {
  const service = {
    ...services[0],
    code: 'post-operative-care',
    policy: {
      ...services[0].policy,
      body: [
        services[0].description,
        'Địa điểm: Tại gia. Giá cơ bản 99.000 VND/lần. Thời lượng tham khảo: 30 phút.',
        'Phụ phí lấy mức cao nhất trong từng nhóm lông/da, cân nặng và hành vi/sức khỏe; các nhóm cộng trên giá cơ bản. Combo giảm 1% mỗi lượt, tối đa 10% tiền dịch vụ trước phụ phí. Phí bậc giá áp dụng theo chính sách báo giá hiện hành. Chăm sóc sức khỏe không thay thế chẩn đoán hoặc điều trị của bác sĩ thú y.',
        'Giữ nguyên điều khoản công bố riêng.'
      ].join('\n')
    }
  };
  const loadCatalog = async () => ({ data: { available: true, services: [service] } });
  render(
    <MemoryRouter initialEntries={['/services/dog-walk-1']}>
      <Routes><Route path="/services/:serviceId" element={<ServiceDetailsPage loadCatalog={loadCatalog} />} /></Routes>
    </MemoryRouter>
  );
  const safety = await screen.findByRole('region', { name: 'Lưu ý an toàn và giới hạn chăm sóc' });
  expect(within(safety).getByText(/không thay thế chẩn đoán/)).toBeVisible();
  expect(screen.queryByText(/99\.000|Combo giảm 1%/)).not.toBeInTheDocument();
  expect(screen.queryByText('Giữ nguyên điều khoản công bố riêng.')).not.toBeInTheDocument();
});

test('service details return a not-found state for an unpublished service', async () => {
  renderAt('/services/removed-service');
  expect(
    await screen.findByRole('heading', { name: 'Không tìm thấy dịch vụ' })
  ).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Quay lại' })
  ).toHaveAttribute('href', '/services');
  expect(screen.getByRole('link', { name: 'Quay lại' })).toHaveClass('pwc-action-link');
});

test('UC-09 separates published service areas and policies with working navigation', async () => {
  renderAt('/service-areas');
  expect(
    await screen.findByRole('heading', { name: 'Khu vực kiểm thử' })
  ).toBeVisible();
  expect(screen.queryByText('Fixture tổng hợp.')).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Quy định đặt lịch' })).not.toBeInTheDocument();
  expect(screen.queryByText('Danh sách được lấy từ thông tin khu vực công khai.')).not.toBeInTheDocument();
  expect(screen.queryByText('Nội dung hiện hành do catalog cung cấp.')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Xem chính sách' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Bạn đã tìm được dịch vụ phù hợp?' })).not.toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Trang chính sách' })).getByRole('link', { name: 'Chính sách dịch vụ', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Chính sách dịch vụ', level: 1 })).toBeVisible();
  expect(screen.queryByRole('searchbox', { name: 'Tìm khu vực' })).not.toBeInTheDocument();
  const rules = screen.getByRole('region', { name: 'Quy định đặt lịch' });
  expect(rules).toBeVisible();
  expect(await within(rules).findByText(/Đặt trước ít nhất 2 giờ/)).toBeVisible();
  expect(within(rules).getByText(/không ở lại qua đêm/)).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Chính sách theo từng dịch vụ' })).not.toBeInTheDocument();
  expect(screen.queryByText('Nội dung hiện hành do catalog cung cấp.')).not.toBeInTheDocument();
  expect(screen.queryByText('Nội dung hiện hành dành cho mèo.')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Xem dịch vụ' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Xem danh sách dịch vụ' })).toHaveAttribute('href', '/services');
  expect(screen.queryByText('Trước khi đặt lịch')).not.toBeInTheDocument();
  expect(screen.queryByText(/Nội dung dưới đây lấy từ phiên bản chính sách/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Hiệu lực từ.*Phiên bản/)).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Xem vùng phục vụ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Tất cả chính sách PawWorld' })).not.toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Trang chính sách' })).getByRole('link', { name: 'Vùng phục vụ', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Khu vực kiểm thử' })).toBeVisible();
});

test('service area page announces pending and forbidden states', async () => {
  const pending = render(
    <MemoryRouter initialEntries={['/service-areas']}>
      <Routes>
        <Route
          path="/service-areas"
          element={
            <ServiceAreasPage
              loadAreas={() => Promise.resolve({ data: null, pending: true })}
            />
          }
        />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByText(/đang được xác nhận/)).toBeVisible();
  pending.unmount();

  render(
    <MemoryRouter initialEntries={['/service-areas']}>
      <Routes>
        <Route
          path="/service-areas"
          element={
            <ServiceAreasPage
              loadAreas={() =>
                Promise.reject(
                  Object.assign(new Error('denied'), { status: 403 })
                )
              }
            />
          }
        />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Bạn chưa thể xem thông tin này'
  );
});

test('A4: ServiceListPage hides multi-service ServiceBasket for signed-in customers while keeping service booking links', async () => {
  const customerSession = {
    resolve: async () => ({
      status: 'authenticated',
      user: { id: 'customer-1', displayName: 'Khách thử nghiệm', roles: ['CUSTOMER'] },
      getCsrfToken: () => 'csrf'
    })
  };
  render(
    <MemoryRouter initialEntries={['/services']}>
      <Routes>
        <Route
          element={
            <SessionProvider adapter={customerSession}>
              <PublicSiteLayout />
            </SessionProvider>
          }
        >
          <Route
            path="/services"
            element={<ServiceListPage loadCatalog={() => Promise.resolve({ data: catalog })} />}
          />
        </Route>
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByRole('heading', { name: 'Dắt chó đi dạo' })).toBeVisible();
  expect(screen.getAllByRole('link', { name: 'Đặt dịch vụ' })[0]).toHaveAttribute('href', '/booking/dog-walk-1');
  expect(screen.queryByRole('heading', { name: 'Dịch vụ bạn chọn' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Mở giỏ dịch vụ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Thêm dịch vụ' })).not.toBeInTheDocument();
});

test('SDP-01 & SDP-02: removes redundant session tasks list and shows weight surcharges for non-grooming FACILITY service', async () => {
  const facilityGeneralService = {
    id: 'svc-boarding-1',
    code: 'pet-boarding',
    name: 'Lưu trú thú cưng',
    description: 'Phòng nghỉ thoáng sạch và theo dõi sức khỏe mỗi ngày.',
    scope: 'Theo dõi ăn uống và vệ sinh phòng ở.',
    species: ['DOG', 'CAT'],
    active: true,
    details: { category: 'Lưu trú', locations: ['FACILITY'], durationMinutes: null, preparation: ['Mang theo thức ăn quen dùng'], exclusions: [], faq: [] },
    policy: { body: '' },
    price: { amountVnd: 250000, unitLabel: 'mỗi ngày' },
    pricingDetails: {
      approvedPricing: {
        rules: [{ label: 'Chó lớn', bps: 1000, flatVnd: 0, group: 'WEIGHT', when: { species: 'DOG', minWeightKg: 5, maxWeightKg: 15, maxWeightInclusive: true } }],
        groupStrategy: 'MAX', maxSurchargeBps: 13500, comboPerVisitBps: 1000, comboMaxBps: 1000, groomingSizes: []
      },
      tierRates: [{ code: 'MEMBER', discountBps: 0 }]
    },
    careWorkflow: {
      version: 1,
      steps: [
        { phase: 'CHECK_IN', title: 'Kiểm tra sổ tiêm', instructions: 'Xác nhận tình trạng khi nhận bé.', species: ['DOG'], locations: ['FACILITY'] },
        { phase: 'EXECUTION', title: 'Cho ăn đúng cữ', instructions: 'Chia khẩu phần theo hướng dẫn.', species: ['DOG'], locations: ['FACILITY'] }
      ]
    }
  };
  renderAt('/services/svc-boarding-1', { ...catalog, services: [...catalog.services, facilityGeneralService] });
  expect(await screen.findByRole('heading', { name: 'Lưu trú thú cưng', level: 1 })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Việc trong mỗi buổi' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Phụ phí theo cân nặng' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Ưu đãi đặt lịch' })).toBeVisible();
});

test('ServiceDetailsPage renders DB photos in hero gallery, care workflow phases and shop mini cards', async () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const hashC = 'c'.repeat(64);
  const dbGrooming = {
    id: 'svc-ear-1',
    code: 'ear-eye-cleaning',
    name: 'Vệ sinh tai/mắt',
    description: 'Làm sạch dịu nhẹ ngoài tai và mắt.',
    scope: 'Quan sát tai mắt\nLau ngoài bằng bông mềm',
    species: ['DOG', 'CAT'],
    groomingBookingEnabled: true,
    details: {
      category: 'Vệ sinh',
      locations: ['FACILITY'],
      durationMinutes: 20,
      photos: [
        { url: `/api/v1/services/svc-ear-1/photos/${hashA}`, alt: 'Nhân viên PawWorldCare vệ sinh tai mắt', role: 'HERO', position: '50% 30%' },
        { url: `/api/v1/services/svc-ear-1/photos/${hashB}`, alt: 'Bộ bông mềm và dung dịch dịu nhẹ', role: 'GALLERY', position: '50% 50%' },
        { url: `/api/v1/services/svc-ear-1/photos/${hashC}`, alt: 'Bước tiếp nhận tại quầy PawWorldCare', role: 'STEP_CHECK_IN', position: '50% 30%' }
      ]
    },
    price: { amountVnd: 50000, currency: 'VND', unitLabel: 'lần' },
    policy: { body: '' },
    careWorkflow: {
      version: 1,
      steps: [
        { phase: 'CHECK_IN', title: 'Kiểm tra an toàn', instructions: 'Xác nhận tình trạng trước buổi.', species: ['DOG'], locations: ['FACILITY'] }
      ]
    }
  };
  const shopSibling = {
    id: 'svc-bath-2',
    code: 'pet-bathing',
    name: 'Tắm và vệ sinh thú cưng',
    description: 'Tắm sạch.',
    scope: 'Tắm và sấy.',
    species: ['DOG', 'CAT'],
    groomingBookingEnabled: true,
    details: { category: 'Vệ sinh', locations: ['FACILITY'], durationMinutes: 60 },
    price: { amountVnd: 100000, currency: 'VND', unitLabel: 'lần' },
    policy: { body: '' }
  };
  renderAt('/services/svc-ear-1', { available: true, services: [dbGrooming, shopSibling] });
  expect(await screen.findByRole('heading', { name: 'Vệ sinh tai/mắt', level: 1 })).toBeVisible();
  expect(screen.getByRole('img', { name: 'Nhân viên PawWorldCare vệ sinh tai mắt' }))
    .toHaveAttribute('src', `/api/v1/services/svc-ear-1/photos/${hashA}`);

  const galleryGroup = screen.getByRole('group', { name: 'Thư viện ảnh Vệ sinh tai/mắt' });
  const thumbs = within(galleryGroup).getAllByRole('button');
  expect(thumbs[0]).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(thumbs[1]);
  expect(thumbs[1]).toHaveAttribute('aria-pressed', 'true');
  expect(within(document.querySelector('.pwc-hero-stage')).getByRole('img', { name: 'Bộ bông mềm và dung dịch dịu nhẹ' }))
    .toHaveAttribute('src', `/api/v1/services/svc-ear-1/photos/${hashB}`);

  const workflow = screen.getByRole('region', { name: 'Quy trình chăm sóc của dịch vụ' });
  expect(within(workflow).getByRole('img', { name: 'Bước tiếp nhận tại quầy PawWorldCare' }))
    .toHaveAttribute('src', `/api/v1/services/svc-ear-1/photos/${hashC}`);

  const shopDir = screen.getByRole('region', { name: 'Dịch vụ tại cửa hàng' });
  expect(within(shopDir).getByRole('link', { name: 'Vệ sinh tai/mắt' })).toHaveAttribute('aria-current', 'page');
  expect(within(shopDir).getByText('Đang xem')).toBeVisible();
  expect(within(shopDir).getByRole('link', { name: 'Tắm và vệ sinh thú cưng' })).toBeVisible();
});
