import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll } from '@jest/globals';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { publicPolicyRouteElements } from '../../src/routes/PublicPolicyRoutes.jsx';
import { PublicPolicyProvider } from '../../src/contexts/PublicPolicyContext.jsx';
import { PublicFooter } from '../../src/components/public/PublicFooter.jsx';
import {
  PolicyArticlePage,
  PolicyIndexPage
} from '../../src/pages/public/policies/PolicyPages.jsx';
import { PolicyContextLinks } from '../../src/pages/public/policies/PolicyLinks.jsx';
import {
  findPolicy,
  publicPolicies
} from '../../src/pages/public/policies/policy-catalog.js';
import { draftPolicies } from '../fixtures/policy-draft-catalog.js';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const approvedPolicyFixture = {
  slug: 'approved-example',
  title: 'Chính sách ví dụ đã phê duyệt',
  purpose: 'Fixture chỉ dùng để kiểm tra giao diện.',
  summary: 'Nội dung tổng quan giả lập cho kiểm tra tìm kiếm.',
  keywords: 'từ-khóa-duyệt',
  version: '1.0',
  versionPath: 'v1',
  effectiveDate: '2026-10-31T18:00:00.000Z',
  sections: [
    {
      heading: 'Điều khoản ví dụ',
      paragraphs: ['Nội dung ví dụ từ khóa-duyệt.']
    }
  ]
};

function renderPolicyPath(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>{publicPolicyRouteElements}</Routes>
    </MemoryRouter>
  );
}

test('guest index omits unapproved draft content and explains publication gate', () => {
  expect(publicPolicies).toEqual([]);
  expect(draftPolicies).toHaveLength(12);
  for (const policy of draftPolicies) {
    expect(findPolicy(policy.slug, policy.versionPath)).toBeNull();
  }

  renderPolicyPath('/policies');
  expect(
    screen.getByRole('heading', { name: 'Chính sách & hướng dẫn' })
  ).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent(
    /chưa có chính sách nào được phê duyệt để công khai/i
  );
  expect(
    screen.queryByText(/Bản dự thảo — chưa có hiệu lực/)
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(/59 phút 59 giây thì không đủ điều kiện/)
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'Điều khoản dịch vụ' })
  ).not.toBeInTheDocument();
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
});

test.each([
  ['/policies/terms', 'Chính sách chưa được xuất bản'],
  ['/policies/terms/draft-v1', 'Chính sách chưa được xuất bản'],
  ['/policies/privacy/draft-v1', 'Chính sách chưa được xuất bản']
])('known unpublished route %s hides its draft copy', (path) => {
  renderPolicyPath(path);
  expect(
    screen.getByRole('heading', { name: 'Chính sách chưa được xuất bản' })
  ).toBeVisible();
  expect(
    screen.getByText(/Chưa có phiên bản được phê duyệt để công khai/)
  ).toBeVisible();
  expect(
    screen.queryByText(/Thông tin chỉ nên được dùng cho xác minh liên hệ/)
  ).not.toBeInTheDocument();
});

test('the footer purchase link opens a dedicated page with five current purchase rules', async () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true, status: 200, json: async () => ({
      meta: { schemaVersion: 1 }, data: {
        deliveryFeeVnd: 25000, paymentDeadlineHours: 1, pickupDeadlineHours: 72,
        refusalLimit: 2, faultyProductReportDays: 9, ratingWindowDays: 30
      }
    })
  });
  try {
    render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route path="/" element={<h1>Trang chủ</h1>} />{publicPolicyRouteElements}</Routes>
      <PublicFooter />
    </MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: 'Chính sách mua hàng' }));
    expect(await screen.findByRole('heading', { name: 'Chính sách mua hàng', level: 1 })).toBeVisible();
    for (const heading of ['Đặt hàng', 'Giao, nhận và thanh toán', 'Huỷ đơn và hoàn tiền', 'Sản phẩm lỗi', 'Đánh giá sản phẩm']) {
      expect(await screen.findByRole('heading', { name: heading, level: 2 })).toBeVisible();
    }
    expect(screen.getByText(/25\.000 đ/)).toBeVisible();
    expect(screen.getByText(/trong 72 giờ/)).toBeVisible();
    expect(screen.getByText(/trong vòng 9 ngày/)).toBeVisible();
    expect(screen.getByText(/trong vòng 9 ngày/)).toHaveTextContent('(thời hạn hiện hành)');
    expect(screen.getByText(/Paw World kiểm tra và quyết định đổi đúng cùng sản phẩm/)).toBeVisible();
    expect(screen.getAllByText(/Paw World chuyển khoản hoàn tiền cho bạn/)).toHaveLength(2);
    expect(screen.getByText(/trong 1 giờ kể từ khi đặt hàng/)).toBeVisible();
    expect(screen.getByText(/quá 2 lần, tính từ khi tạo tài khoản/)).toHaveTextContent('chỉ được thanh toán trước');
    expect(screen.getByText(/hoàn toàn bộ số tiền, bao gồm phí giao hàng/)).toBeVisible();
    expect(screen.getByText(/nếu khách hàng từ chối nhận hàng không có lý do/)).toHaveTextContent('không hoàn phí giao hàng');
    expect(screen.getByText(/Nếu không còn cùng sản phẩm để đổi/)).toBeVisible();
    expect(screen.getByText(/sau giảm giá theo hạng khách hàng/)).toHaveTextContent('không bao gồm phí giao hàng');
    expect(screen.getByText(/trong 30 ngày/)).toHaveTextContent('Không đánh giá sản phẩm mua tại quầy');
    const article = screen.getByRole('article', { name: 'Chính sách mua hàng' });
    expect(article).not.toHaveTextContent(/do Admin thiết lập|ngoài hệ thống PWC|Nhân viên bán hàng kiểm tra báo cáo/);
    expect(article.querySelector('.policy-back-link')).toHaveTextContent('Tất cả chính sách');
    expect(article.querySelector('.policy-back-link')).toHaveAttribute('href', '/policies');
    expect(article.querySelector('.policy-contents')).not.toBeInTheDocument();
    expect(article.querySelector('.purchase-policy-actions')).not.toBeInTheDocument();
    expect(article.querySelectorAll('a')).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/public/purchase-policy', expect.objectContaining({ cache: 'no-store' }));
  } finally {
    if (originalFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = originalFetch;
  }
});

test('purchase policy failure does not invent policy values and can retry', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
    .mockResolvedValue({ ok: true, status: 200, json: async () => ({
      meta: { schemaVersion: 1 }, data: {
        deliveryFeeVnd: 25000, paymentDeadlineHours: 1, pickupDeadlineHours: 72,
        refusalLimit: 2, faultyProductReportDays: 7, ratingWindowDays: 30
      }
    }) });
  try {
    renderPolicyPath('/policies/purchase');
    expect(await screen.findByRole('alert')).toHaveTextContent('Chưa tải được chính sách mua hàng hiện hành');
    expect(screen.queryByText(/25\.000 đ/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('heading', { name: 'Đặt hàng', level: 2 })).toBeVisible();
  } finally {
    if (originalFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = originalFetch;
  }
});

test.each([undefined, {}, { purchasePolicyProductId: 'https://example.invalid' },
  { purchasePolicyProductId: '../account' }, { purchasePolicyProductId: '/products/aaaaaaaaaaaaaaaaaaaaaaaa' }])(
  'purchase policy direct/invalid source retains All policies (%j)', state => {
    render(<MemoryRouter initialEntries={[{ pathname: '/policies/purchase', state }]}>
      <Routes>{publicPolicyRouteElements}</Routes>
    </MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Tất cả chính sách' })).toHaveAttribute('href', '/policies');
    expect(screen.queryByRole('link', { name: 'Quay lại chi tiết sản phẩm' })).not.toBeInTheDocument();
  }
);

test.each(['/policies/missing', '/policies/missing/v1'])(
  'unknown policy route %s returns an in-app not-found state',
  async (path) => {
    renderPolicyPath(path);
    const heading = await screen.findByRole('heading', { name: 'Không tìm thấy chính sách này' });
    expect(
      heading
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Xem danh sách chính sách' })
    ).toHaveAttribute('href', '/policies');
  }
);

test('approved catalog entries can be searched and linked to the current policy', () => {
  render(
    <MemoryRouter>
      <PolicyIndexPage policies={[approvedPolicyFixture]} />
    </MemoryRouter>
  );
  expect(
    screen.getByRole('heading', { name: 'Chính sách & hướng dẫn' })
  ).toBeVisible();
  expect(
    screen.getByRole('link', { name: 'Đọc Chính sách ví dụ đã phê duyệt' })
  ).toHaveAttribute('href', '/policies/approved-example');

  fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm chính sách' }), {
    target: { value: 'từ-khóa-duyệt' }
  });
  expect(
    screen.getByRole('link', { name: 'Đọc Chính sách ví dụ đã phê duyệt' })
  ).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm chính sách' }), {
    target: { value: 'không khớp' }
  });
  expect(
    screen.getByText('Không tìm thấy chính sách phù hợp. Hãy thử từ khóa khác.')
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xóa từ khóa' }));
  expect(screen.getByRole('searchbox')).toHaveFocus();
  expect(screen.getByRole('searchbox')).toHaveValue('');
  expect(screen.getByRole('link', { name: 'Đọc Chính sách ví dụ đã phê duyệt' })).toBeVisible();
});

test('approved article displays purpose, version, effective date and matching contents order', () => {
  render(
    <MemoryRouter initialEntries={['/policies/approved-example/v1#policy-section-0']}>
      <Routes>
        <Route
          path="/policies/:slug/:version"
          element={<PolicyArticlePage policies={[approvedPolicyFixture]} />}
        />
      </Routes>
    </MemoryRouter>
  );
  expect(
    screen.getByRole('heading', { name: 'Chính sách ví dụ đã phê duyệt' })
  ).toBeVisible();
  expect(
    screen.getByText('Fixture chỉ dùng để kiểm tra giao diện.')
  ).toBeVisible();
  fireEvent.click(screen.getByText('Thông tin phiên bản'));
  expect(screen.getByText('1.0')).toBeVisible();
  expect(screen.getByText('01/11/2026')).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Mở bản cố định' })
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('navigation', { name: 'Mục lục bài viết' })
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'Điều khoản ví dụ', level: 2 })
  ).toBeVisible();
  expect(screen.getByRole('link', { name: 'Điều khoản ví dụ' })).toHaveAttribute('href', '#policy-section-0');
  expect(screen.getByRole('link', { name: 'Điều khoản ví dụ' })).not.toHaveClass('pwc-action-link');
  const help = screen.getByRole('link', { name: 'Cần giải thích thêm?' });
  expect(help).toHaveClass('pwc-action-link');
  expect(help).toHaveAttribute('href', '/contact');
  expect(screen.getByRole('heading', { name: 'Điều khoản ví dụ', level: 2 })).toHaveFocus();
});

test('current article never exposes a fixed-version link', () => {
  render(
    <MemoryRouter initialEntries={['/policies/approved-example']}>
      <Routes>
        <Route path="/policies/:slug" element={<PolicyArticlePage policies={[approvedPolicyFixture]} />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.queryByRole('link', { name: /Mở bản cố định|Mở liên kết phiên bản cố định/ })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Tất cả chính sách' })).toHaveAttribute('href', '/policies');
});

function CurrentPath() {
  const location = useLocation();
  return <output data-testid="current-policy-path">{location.pathname + location.search + location.hash}</output>;
}

test('old version deep links show the current policy and drop stale section anchors', async () => {
  const current = { ...approvedPolicyFixture, version: '2.0', versionPath: 'v2', title: 'Chính sách V2' };
  render(<MemoryRouter initialEntries={['/policies/approved-example/v1?utm=bookmark#policy-section-0']}>
    <PublicPolicyProvider policies={[current]}>
      <Routes>{publicPolicyRouteElements}</Routes><CurrentPath />
    </PublicPolicyProvider>
  </MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Chính sách V2' })).toBeVisible();
  expect(screen.getByTestId('current-policy-path')).toHaveTextContent('/policies/approved-example?utm=bookmark');
  expect(screen.queryByText('Phiên bản lưu trữ')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /bản cố định/i })).not.toBeInTheDocument();
});

test('opening a policy page refreshes the live catalog to a newly published version', async () => {
  const old = { ...approvedPolicyFixture, title: 'Chính sách V1' };
  const newest = { ...old, title: 'Chính sách V2', version: '2.0', versionPath: 'v2' };
  const load = jest.fn().mockResolvedValueOnce([old]).mockResolvedValue([newest]);
  render(<MemoryRouter initialEntries={['/policies/approved-example']}>
    <PublicPolicyProvider loadPolicies={load}>
      <Routes>{publicPolicyRouteElements}</Routes>
    </PublicPolicyProvider>
  </MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Chính sách V2' })).toBeVisible();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
});

test('navigating between policy articles via the footer fetches newly published versions', async () => {
  const terms = { ...approvedPolicyFixture, slug: 'terms', title: 'Terms V1' };
  const termsV2 = { ...terms, title: 'Terms V2', version: '2.0', versionPath: 'v2' };
  const privacyV1 = { ...approvedPolicyFixture, slug: 'privacy', title: 'Privacy V1' };
  const privacyV2 = { ...privacyV1, title: 'Privacy V2', version: '2.0', versionPath: 'v2' };
  let published = [terms, privacyV1];
  const load = jest.fn(async () => published);

  render(<MemoryRouter initialEntries={['/policies/terms']}>
    <PublicPolicyProvider loadPolicies={load}>
      <Routes>{publicPolicyRouteElements}</Routes>
      <PublicFooter policyReading />
      <CurrentPath />
    </PublicPolicyProvider>
  </MemoryRouter>);

  expect(await screen.findByRole('heading', { name: 'Terms V1' })).toBeVisible();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

  // Privacy V2 is published after the Terms page has already loaded.
  published = [terms, privacyV2];
  fireEvent.click(screen.getByRole('link', { name: 'Chính sách bảo mật' }));
  expect(screen.getByTestId('current-policy-path')).toHaveTextContent('/policies/privacy');
  expect(await screen.findByRole('heading', { name: 'Privacy V2' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Privacy V1' })).not.toBeInTheDocument();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(3));

  // Navigating back through the same mounted route must refresh Terms too.
  published = [termsV2, privacyV2];
  fireEvent.click(screen.getByRole('link', { name: 'Điều khoản sử dụng' }));
  expect(screen.getByTestId('current-policy-path')).toHaveTextContent('/policies/terms');
  expect(await screen.findByRole('heading', { name: 'Terms V2' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Terms V1' })).not.toBeInTheDocument();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(4));
});

test('policy dialog ignores a legacy version query and reads the current published text', async () => {
  const current = { ...approvedPolicyFixture, slug: 'terms', version: '2.0', versionPath: 'v2', title: 'Điều khoản V2' };
  render(<MemoryRouter initialEntries={['/register?read-policy=terms&policy-version=v1']}>
    <PublicPolicyProvider policies={[current]}>
      <PolicyContextLinks context="registration" />
      <CurrentPath />
    </PublicPolicyProvider>
  </MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Điều khoản V2' })).toBeVisible();
  expect(screen.getByTestId('current-policy-path')).toHaveTextContent('/register?read-policy=terms');
  expect(screen.getByTestId('current-policy-path')).not.toHaveTextContent('policy-version');
  expect(screen.queryByRole('link', { name: /bản cố định/i })).not.toBeInTheDocument();
});

test('registration context links point to current published paths without draft placeholders', () => {
  render(
    <MemoryRouter>
      <PolicyContextLinks context="registration" />
    </MemoryRouter>
  );
  expect(
    screen.getByRole('link', { name: 'Điều khoản sử dụng tài khoản' })
  ).toHaveAttribute('href', '/policies/terms');
  expect(
    screen.getByRole('link', { name: 'Chính sách quyền riêng tư' })
  ).toHaveAttribute('href', '/policies/privacy');
  expect(
    screen.getByRole('link', { name: 'Chính sách OTP và liên hệ' })
  ).toHaveAttribute('href', '/policies/contact-verification');
});

test.each([
  [
    'booking',
    [
      '/policies/booking',
      '/policies/payments',
      '/policies/cancellations-refunds',
      '/policies/service-areas'
    ]
  ],
  [
    'account',
    [
      '/policies/privacy',
      '/policies/terms',
      '/policies/contact-verification'
    ]
  ],
  [
    'sitterApplication',
    [
      '/policies/terms',
      '/policies/privacy',
      '/policies/sitter-onboarding',
      '/policies/contact-verification'
    ]
  ]
])(
  '%s context preserves intended policy destinations',
  (context, expectedPaths) => {
    render(
      <MemoryRouter>
        <PolicyContextLinks context={context} />
      </MemoryRouter>
    );
    const paths = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(paths).toEqual(expectedPaths);
  }
);
