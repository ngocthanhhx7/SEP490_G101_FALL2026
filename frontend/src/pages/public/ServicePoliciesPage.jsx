import { Link } from 'react-router-dom';
import { DEFAULT_PUBLIC_BOOKING_POLICY } from '../../constants/public-booking-policy.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { CatalogEmpty, CatalogState } from './PublicCatalog.jsx';
import { loadPublicBookingPolicy, loadPublicCatalog } from '../../services/public-catalog-api.js';
import { bookingNoticeMinutes, noticeLabel } from '../../utils/booking-presentation.js';

function BookingTimeLimits({ policy, maxVisits }) {
  if (policy.status === 'loading') {
    return <div className="pwc-state-card" role="status">Đang tải thời hạn đặt lịch…</div>;
  }
  if (policy.status !== 'success') {
    return (
      <>
        <p role="alert">Chưa tải được thời hạn đặt lịch. Vui lòng thử lại.</p>
        <button className="pwc-text-button" type="button" onClick={policy.retry}>Thử lại</button>
      </>
    );
  }
  const { maxSpanDays } = policy.data;
  return <p>Đặt trước ít nhất {noticeLabel(bookingNoticeMinutes(policy.data))}. Một lịch đặt có tối đa {maxVisits} buổi và kéo dài tối đa {maxSpanDays} ngày tính từ buổi đầu đến buổi cuối.</p>;
}

function BookingPolicySummary({ policy }) {
  const { maxVisits, freeCancellationHours, cancellationFeePercent, paymentWindowMinutes } = {
    ...DEFAULT_PUBLIC_BOOKING_POLICY,
    ...(policy.status === 'success' ? policy.data : {})
  };
  return (
    <section className="pwc-info-section" aria-labelledby="pwc-booking-policy-title">
      <div className="pwc-section-heading">
        <h2 id="pwc-booking-policy-title">Quy định đặt lịch</h2>
      </div>
      <div className="pwc-policy-list">
        <article className="pwc-policy-list-card">
          <h3>Thời hạn đặt lịch</h3>
          <BookingTimeLimits policy={policy} maxVisits={maxVisits} />
        </article>
        <article className="pwc-policy-list-card">
          <h3>Chính sách huỷ</h3>
          <p>Miễn phí khi huỷ từ {freeCancellationHours} giờ trở lên trước giờ bắt đầu buổi, hoặc khi chưa có pet sitter nhận buổi.</p>
          <p>Nếu huỷ muộn hơn khi đã có pet sitter nhận, Paw World giữ {cancellationFeePercent}% giá buổi trước giảm giá.</p>
          <p>Miễn phí khi nhân viên huỷ vì không có pet sitter hoặc pet sitter không đến. Nếu pet sitter không vào được nhà vì lý do từ phía khách, Paw World giữ {cancellationFeePercent}% giá buổi trước giảm giá.</p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Thanh toán</h3>
          <p>Thanh toán qua payOS khi đặt lịch, trong vòng {paymentWindowMinutes} phút. Khi quá hạn và payOS xác nhận chưa thanh toán, lịch không còn được giữ.</p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Chính sách hoàn tiền</h3>
          <p>Buổi bị huỷ được hoàn ngay sau khi trừ phí huỷ muộn nếu có. Khoản hoàn do Admin duyệt cho sự cố hoặc khiếu nại cũng được chi trả. Kế toán Paw World hoàn tiền bằng chuyển khoản ngoài PWC.</p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Chính sách trách nhiệm</h3>
          <p>Paw World thực hiện các việc chăm sóc đã xác nhận và thông báo sự cố cho khách. Dịch vụ không bao gồm dùng thuốc, điều trị thú y hoặc chăm sóc qua đêm.</p>
          <p>Khách cung cấp đúng thông tin và lời dặn chăm sóc thú cưng, chuẩn bị đồ dùng cần thiết và bảo đảm pet sitter vào được nơi chăm sóc đúng giờ.</p>
        </article>
      </div>
    </section>
  );
}

export function ServicePoliciesPage({ loadCatalog = loadPublicCatalog, loadPolicy = loadPublicBookingPolicy }) {
  const catalog = useApiResource(loadCatalog);
  const policy = useApiResource(loadPolicy);
  return (
    <div className="pwc-page pwc-service-policies-page">
      <section className="pwc-page-intro" aria-labelledby="pwc-service-policies-title">
        <h1 id="pwc-service-policies-title">Chính sách dịch vụ</h1>
      </section>

      <BookingPolicySummary policy={policy} />

      <section
        className="pwc-info-section pwc-policy-list-section"
        aria-labelledby="pwc-policies-title"
      >
        <div className="pwc-section-heading">
          <h2 id="pwc-policies-title">Chính sách theo từng dịch vụ</h2>
        </div>
        {catalog.status !== 'success' ? (
          <CatalogState
            resource={catalog}
            emptyTitle="Chưa có chính sách được công bố"
            emptyBody="Thông tin chính sách sẽ hiển thị khi có danh mục hiện hành."
          />
        ) : !catalog.data?.available || catalog.data.services.length === 0 ? (
          <CatalogEmpty
            title="Chưa có chính sách được công bố"
            body="Thông tin chính sách sẽ hiển thị khi có dịch vụ hiện hành."
          />
        ) : (
          <div className="pwc-policy-list">
            {catalog.data.services.map((service) => (
                <article className="pwc-policy-list-card" key={service.id}>
                  <p className="pwc-eyebrow">{service.name}</p>
                  <h3>{service.policy.title}</h3>
                  <p className="pwc-policy-body">{service.policy.body}</p>
                  <Link
                    className="pwc-button pwc-button-light"
                    to={
                      '/services/' + encodeURIComponent(service.id)
                    }
                  >
                    Xem dịch vụ
                  </Link>
                </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
