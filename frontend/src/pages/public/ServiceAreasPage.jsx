import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DEFAULT_PUBLIC_BOOKING_POLICY } from '../../constants/public-booking-policy.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { CatalogEmpty, CatalogState } from './PublicCatalog.jsx';
import {
  loadPublicBookingPolicy,
  loadPublicCatalog,
  loadPublicServiceAreas
} from '../../services/public-catalog-api.js';
import { formatPolicyDate } from '../../utils/catalog-format.js';
import { filterServiceAreas } from '../../utils/service-area-search.js';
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

export function ServiceAreasPage({
  loadAreas = loadPublicServiceAreas,
  loadCatalog = loadPublicCatalog,
  loadPolicy = loadPublicBookingPolicy
}) {
  const areas = useApiResource(loadAreas);
  const catalog = useApiResource(loadCatalog);
  const policy = useApiResource(loadPolicy);
  const [search, setSearch] = useState('');
  const matches = filterServiceAreas(areas.data?.areas ?? [], search);

  return (
    <div className="pwc-page pwc-service-areas-page">
      <section className="pwc-page-intro" aria-labelledby="pwc-areas-title">
        <p className="pwc-eyebrow">Trước khi đặt lịch</p>
        <h1 id="pwc-areas-title">Khu vực phục vụ & chính sách</h1>
        <p className="pwc-lead">
          Xem khu vực và thông tin áp dụng được công bố cho từng dịch vụ.
        </p>
      </section>

      <section
        className="pwc-info-section"
        aria-labelledby="pwc-areas-section-title"
      >
        <div className="pwc-section-heading">
          <h2 id="pwc-areas-section-title">Khu vực phục vụ</h2>
          <p>Danh sách được lấy từ thông tin khu vực công khai.</p>
        </div>
        {areas.status !== 'success' ? (
          <CatalogState
            resource={areas}
            emptyTitle="Chưa có khu vực được công bố"
            emptyBody="Khu vực phục vụ sẽ hiển thị khi có thông tin hiện hành."
          />
        ) : !areas.data?.available ? (
          <CatalogEmpty
            title="Thông tin khu vực đang được cập nhật"
            body="Vui lòng quay lại sau để xem phạm vi phục vụ hiện hành."
          />
        ) : areas.data.areas.length > 0 ? (<>
          <label className="pwc-area-search">Tìm khu vực
            <input type="search" className="pwc-control" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} />
          </label>
          {matches.length ? <ul className="pwc-area-list">
            {matches.map((area) => (
              <li className="pwc-area-card" key={area.id}>
                <h3>{area.name}</h3>
                {area.description && <p>{area.description}</p>}
              </li>
            ))}
          </ul> : <p role="status">Chưa tìm thấy khu vực khớp với từ khóa.</p>}
        </>) : (
          <CatalogEmpty
            title="Chưa có khu vực được công bố"
            body="Khu vực phục vụ sẽ hiển thị khi có thông tin hiện hành."
          />
        )}
      </section>

      <BookingPolicySummary policy={policy} />

      <section
        className="pwc-info-section pwc-policy-list-section"
        aria-labelledby="pwc-policies-title"
      >
        <div className="pwc-section-heading">
          <h2 id="pwc-policies-title">Chính sách dịch vụ</h2>
          <p>
            Nội dung dưới đây lấy từ phiên bản chính sách đang được công bố cùng
            dịch vụ.
          </p>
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
            {catalog.data.services.map((service) => {
              const date = formatPolicyDate(service.policy.effectiveAt);
              return (
                <article className="pwc-policy-list-card" key={service.id}>
                  <p className="pwc-eyebrow">{service.name}</p>
                  <h3>{service.policy.title}</h3>
                  {date && (
                    <p className="pwc-policy-meta">
                      Hiệu lực từ {date} · Phiên bản {service.policy.version}
                    </p>
                  )}
                  <p className="pwc-policy-body">{service.policy.body}</p>
                  <Link
                    className="pwc-inline-link"
                    to={
                      '/services/' + encodeURIComponent(service.id) + '#policy'
                    }
                  >
                    Xem dịch vụ
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section
        className="pwc-service-next"
        aria-labelledby="pwc-area-contact-title"
      >
        <div>
          <h2 id="pwc-area-contact-title">Bạn đã tìm được dịch vụ phù hợp?</h2>
          <p>Xem danh mục hiện hành hoặc đăng nhập để tiếp tục đặt lịch.</p>
        </div>
        <Link className="pwc-button pwc-button-primary" to="/services">
          Xem dịch vụ
        </Link>
      </section>
    </div>
  );
}
