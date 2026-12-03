import { Link } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource.js';
import { CatalogState } from './PublicCatalog.jsx';
import { loadPublicBookingPolicy } from '../../services/public-catalog-api.js';
import { loadBookingResponsibilityPolicy } from '../../services/public-policy-api.js';
import { bookingNoticeMinutes, noticeLabel } from '../../utils/booking-presentation.js';

function ResponsibilityPolicyBody({ responsibility }) {
  if (responsibility.status === 'loading') {
    return <p role="status">Đang tải chính sách trách nhiệm…</p>;
  }
  if (responsibility.status === 'empty') {
    return <p>Chính sách đang được cập nhật.</p>;
  }
  if (responsibility.status !== 'success') {
    return (
      <CatalogState
        resource={responsibility}
        emptyTitle="Chính sách đang được cập nhật."
        emptyBody="Chính sách trách nhiệm sẽ hiển thị khi được công bố."
      />
    );
  }
  const sections = Array.isArray(responsibility.data?.sections) ? responsibility.data.sections : [];
  if (!sections.length) {
    return <p>Chính sách đang được cập nhật.</p>;
  }
  return (
    <div className="pwc-policy-responsibility">
      {sections.map((section, index) => (
        <div className="pwc-policy-responsibility-section" key={section.heading || index}>
          {section.heading && <h4>{section.heading}</h4>}
          {Array.isArray(section.paragraphs) && section.paragraphs.map((paragraph, pIndex) => (
            <p key={pIndex}>{paragraph}</p>
          ))}
          {Array.isArray(section.items) && section.items.length > 0 && (
            <ul>
              {section.items.map((item, iIndex) => (
                <li key={iIndex}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

function BookingPolicySummary({ policy, responsibility }) {
  if (policy.status !== 'success') {
    return (
      <section className="pwc-info-section" aria-labelledby="pwc-booking-policy-title">
        <div className="pwc-section-heading">
          <h2 id="pwc-booking-policy-title">Quy định đặt lịch</h2>
        </div>
        <CatalogState
          resource={policy}
          emptyTitle="Chưa có chính sách được công bố"
          emptyBody="Quy định đặt lịch sẽ hiển thị khi có cấu hình hiện hành."
        />
      </section>
    );
  }

  const {
    maxSpanDays,
    maxVisits,
    freeCancellationHours,
    cancellationFeePercent,
    paymentWindowMinutes
  } = policy.data;

  return (
    <section className="pwc-info-section" aria-labelledby="pwc-booking-policy-title">
      <div className="pwc-section-heading">
        <h2 id="pwc-booking-policy-title">Quy định đặt lịch</h2>
      </div>
      <div className="pwc-policy-list">
        <article className="pwc-policy-list-card">
          <h3>Thời hạn đặt lịch</h3>
          <p>
            Đặt trước ít nhất {noticeLabel(bookingNoticeMinutes(policy.data))}. Một lịch đặt có tối đa {maxVisits} buổi và kéo dài tối đa {maxSpanDays} ngày, tính từ buổi đầu đến buổi cuối.
          </p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Chính sách huỷ</h3>
          <p>
            Huỷ miễn phí khi còn từ {freeCancellationHours} giờ trở lên trước buổi, hoặc khi chưa có pet sitter nhận buổi. Huỷ muộn hơn mất {cancellationFeePercent}% giá buổi đó, tính trước giảm giá. Miễn phí khi Staff huỷ vì không có pet sitter rảnh hoặc pet sitter không đến. Mất {cancellationFeePercent}% giá buổi, tính trước giảm giá, khi pet sitter không vào được nhà do phía khách.
          </p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Thanh toán</h3>
          <p>
            Lịch đặt được trả qua payOS ngay khi đặt, trong {paymentWindowMinutes} phút. Quá hạn mà payOS xác nhận chưa trả thì lịch không được giữ nữa.
          </p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Chính sách hoàn tiền</h3>
          <p>
            Buổi bị huỷ được hoàn ngay, trừ phí huỷ muộn nếu có. Khoản Admin duyệt cho sự cố hoặc khiếu nại cũng được hoàn. Kế toán Paw World chuyển khoản hoàn tiền ngoài hệ thống.
          </p>
        </article>
        <article className="pwc-policy-list-card">
          <h3>Chính sách trách nhiệm</h3>
          <ResponsibilityPolicyBody responsibility={responsibility} />
        </article>
      </div>
    </section>
  );
}

export function ServicePoliciesPage({
  loadPolicy = loadPublicBookingPolicy,
  loadResponsibility = loadBookingResponsibilityPolicy
}) {
  const policy = useApiResource(loadPolicy);
  const responsibility = useApiResource(loadResponsibility);

  return (
    <div className="pwc-page pwc-service-policies-page">
      <section className="pwc-page-intro" aria-labelledby="pwc-service-policies-title">
        <h1 id="pwc-service-policies-title">Chính sách dịch vụ</h1>
      </section>

      <BookingPolicySummary policy={policy} responsibility={responsibility} />

      <div className="pwc-policy-services-cta">
        <Link className="pwc-button pwc-button-primary" to="/services">
          Xem danh sách dịch vụ
        </Link>
      </div>
    </div>
  );
}
