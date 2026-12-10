import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Backpack,
  Ban,
  CalendarCheck2,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  FileText,
  MapPin,
  PawPrint,
  Receipt,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { serviceDetailPath } from '../../components/public/service-catalog/service-catalog-helpers.js';
import { SERVICE_LOCATION_LABELS } from '../../constants/service-locations.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { ServiceBackLink } from '../../components/ui/ServiceBackLink.jsx';
import { loadPublicCatalog } from '../../services/public-catalog-api.js';
import { formatCatalogPrice } from '../../utils/catalog-format.js';
import { MISSING_HOME_DURATION_MESSAGE, bookingActions, canBookOnline, isMissingHomeDuration, isShopGrooming } from '../../utils/shop-grooming.js';
import { CatalogState } from './PublicCatalog.jsx';
import { ServiceCareWorkflow } from './ServiceCareWorkflow.jsx';
import { ServicePriceDetails } from './ServicePriceDetails.jsx';
import { serviceVisual } from './service-visuals.js';
import '../../styles/public-catalog-system.css';
import './service-detail.css';

const SPECIES = { DOG: 'Chó', CAT: 'Mèo' };
const SERVICE_GROUPS = [
  { label: 'Chăm sóc tại nhà', codes: ['home-care', 'home-visit'] },
  { label: 'Dắt chó đi dạo', codes: ['dog-walking'] },
  { label: 'Đưa thú đi khám (Vet trip)', codes: ['vet-escort'] },
  { label: 'Tắm và cắt tỉa', codes: ['bath-grooming', 'pet-bathing', 'hair-trimming'] }
];
const SAFETY_SERVICES = new Set(['post-operative-care', 'basic-health-check', 'vet-escort', 'ear-eye-cleaning', 'pet-massage']);
// Preserve the safety clause from old provisioning copy without displaying outdated prices.
const LEGACY_CHARGES = /^Phụ phí lấy mức cao nhất trong từng nhóm lông\/da, cân nặng và hành vi\/sức khỏe; các nhóm cộng trên giá cơ bản\. Combo giảm \d+% mỗi lượt, tối đa \d+% tiền dịch vụ trước phụ phí\. Phí bậc giá áp dụng theo chính sách báo giá hiện hành\. (Chăm sóc sức khỏe không thay thế chẩn đoán hoặc điều trị của bác sĩ thú y\.)$/;
const LEGACY_PRICE_ANSWER = 'Tiền dịch vụ theo đơn vị công bố, trừ combo rồi cộng phụ phí theo nhóm và phí bậc giá. Báo giá được xác nhận trước khi đặt.';
const BOOKING_STEPS = [
  ['Chọn thú cưng và lịch', 'Chọn nơi chăm sóc và thời gian phù hợp.', PawPrint],
  ['Kiểm tra báo giá', 'Xem chi tiết giá và xác nhận điều kiện đặt lịch.', Receipt],
  ['Theo dõi lịch hẹn', 'Xem trạng thái trong mục lịch hẹn của bạn.', Clock3],
  ['Xem kết quả chăm sóc', 'Xem checklist, ảnh hoặc ghi chú được chia sẻ.', Camera]
];
const SHOP_STEPS = [
  ['Chọn thú cưng và khung giờ', 'Chọn lịch còn trống tại cửa hàng.', PawPrint],
  ['Kiểm tra báo giá', 'Xem báo giá và xác nhận lịch hẹn.', Receipt],
  ['Theo dõi lịch hẹn', 'Xem thời gian hẹn để đưa bé tới cửa hàng.', Clock3]
];

function getPublicCopy(service) {
  const safetyService = SAFETY_SERVICES.has(service.code);
  const safety = [];
  const exclusions = service.details?.exclusions ?? [];
  if (safetyService) {
    for (const line of service.policy.body.split(/\r?\n/)) {
      const legacy = line.trim().match(LEGACY_CHARGES);
      if (legacy) safety.push(legacy[1]);
    }
    safety.push(...exclusions);
  }
  const faq = service.details?.faq?.filter(item =>
    item.question !== 'Giá cuối cùng được tính như thế nào?' || item.answer !== LEGACY_PRICE_ANSWER
  ) ?? [];
  return { safety, exclusions: safetyService ? [] : exclusions, faq };
}

function BookingActions({ actions, fallback }) {
  if (!actions.length) return fallback;
  return actions.map((action, index) => (
    <Link
      className={'pwc-button ' + (index === 0 ? 'pwc-button-primary' : 'pwc-button-light')}
      key={action.kind}
      to={action.to}
    >
      {action.label}
      {index === 0 && <ArrowRight size={18} aria-hidden="true" />}
    </Link>
  ));
}

function ServicePhoto({ visual, compact = false }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={compact ? 'pwc-detail-thumb-media' : 'pwc-detail-media'}>
      {visual?.src && !failed ? (
        <img
          className="pwc-service-detail-photo"
          src={visual.src}
          alt={compact ? '' : visual.alt}
          style={{ objectPosition: visual.position }}
          onError={() => setFailed(true)}
          loading={compact ? 'lazy' : undefined}
          fetchPriority={compact ? undefined : 'high'}
        />
      ) : (
        <span className="pwc-detail-placeholder"><PawPrint aria-hidden="true" />{!compact && ' Ảnh dịch vụ chưa có'}</span>
      )}
    </div>
  );
}

function ServiceHero({ service, actions, price, showAreas, visual }) {
  const compact = usePhoneApp();
  const locations = service.details?.locations?.map(code => SERVICE_LOCATION_LABELS[code]).filter(Boolean).join(' / ');
  const duration = service.details?.durationMinutes;
  const categoryBadge = service.details?.category || locations || 'Dịch vụ chăm sóc';
  const shopClosed = service.groomingBookingEnabled === false && isShopGrooming(service);
  const priceAction = (
    <button type="button" className={compact ? 'pwc-detail-quick-action' : 'pwc-button pwc-button-light pwc-detail-price-button'}
      aria-label="Chi tiết giá và phụ phí" aria-controls="pricing"
      onClick={() => {
        const pricing = document.getElementById('pricing');
        pricing?.focus({ preventScroll: true });
        pricing?.scrollIntoView?.({ block: 'start' });
      }}>
      {compact && <FileText size={22} aria-hidden="true" />}
      {compact ? 'Giá và phụ phí' : 'Chi tiết giá và phụ phí'}
    </button>
  );
  const areaAction = showAreas && (
    <Link className={compact ? 'pwc-detail-quick-action' : 'pwc-button pwc-button-light'} to="/service-areas" aria-label="Kiểm tra khu vực phục vụ">
      <MapPin size={compact ? 22 : 17} aria-hidden="true" />
      {compact ? 'Khu vực phục vụ' : 'Kiểm tra khu vực phục vụ'}
    </Link>
  );
  return (
    <section className="pwc-service-detail-hero pwc-svc-hero-card" aria-labelledby="pwc-service-title">
      <div className="pwc-detail-intro">
        <span className="pwc-svc-hero-badge">{categoryBadge}</span>
        <h1 id="pwc-service-title">{service.name}</h1>
        {service.description && <p className="pwc-detail-description">{service.description}</p>}
        <ul className="pwc-detail-facts" role="list" aria-label="Thông tin dịch vụ">
          <li><PawPrint aria-hidden="true" />{service.species.map(code => SPECIES[code]).join(' và ')}</li>
          {locations && <li><MapPin aria-hidden="true" />{locations}</li>}
          {duration && <li><Clock3 aria-hidden="true" />{duration} phút</li>}
        </ul>
        <div className="pwc-detail-rate">
          <div className="pwc-detail-rate-main">
            <span>Giá tham khảo</span>
            <strong>{price ?? 'Chưa công bố'}</strong>
            <small>Giá cuối cùng được xác nhận rõ theo thông tin của bé trước khi đặt.</small>
          </div>
          {compact ? <div className="pwc-detail-quick-actions" role="group" aria-label="Thông tin đặt dịch vụ">
            {priceAction}
            {areaAction}
          </div> : priceAction}
        </div>
        {shopClosed && <p className="pwc-detail-availability">Đặt lịch chăm sóc tại cửa hàng chưa mở.</p>}
        {!shopClosed && isMissingHomeDuration(service) && (
          <p className="pwc-detail-availability" role="status">{MISSING_HOME_DURATION_MESSAGE}</p>
        )}
        <div className="pwc-service-detail-actions">
          <BookingActions actions={actions} fallback={<Link className="pwc-button pwc-button-light" to="/contact">Hỏi về lịch phục vụ</Link>} />
          {!compact && areaAction}
        </div>
      </div>
      <div className="pwc-detail-hero-visual">
        <ServicePhoto key={visual?.src} visual={visual} />
        {locations && (
          <div className="pwc-hero-visual-caption" aria-hidden="true">
            <ShieldCheck size={16} />
            <span>{locations}</span>
          </div>
        )}
      </div>
    </section>
  );
}

function TrustStrip({ hasWorkflow, generalBooking }) {
  const items = [
    [ClipboardCheck, 'Quy trình rõ ràng', 'Biết trước các công việc tiếp nhận, chăm sóc và bàn giao cho bé.'],
    [hasWorkflow || generalBooking ? Camera : ShieldCheck, hasWorkflow || generalBooking ? 'Cập nhật kết quả' : 'Tiếp nhận tận tâm', hasWorkflow || generalBooking ? 'Ghi nhận checklist và hình ảnh chăm sóc khi dịch vụ hỗ trợ.' : 'Trao đổi kỹ tình trạng thực tế của thú cưng trước khi thực hiện.'],
    [Receipt, 'Minh bạch báo giá', 'Hiển thị chi tiết đơn vị tính, phụ phí và ưu đãi trước khi xác nhận.'],
    [CalendarCheck2, 'Theo dõi lịch hẹn', 'Kiểm tra tiến độ và trạng thái phục vụ trực tuyến mọi lúc.']
  ];
  return (
    <section className="pwc-svc-trust-strip" aria-label="Cam kết dịch vụ">
      {items.map(([Icon, title, body]) => (
        <div key={title} className="pwc-svc-trust-card">
          <span className="pwc-svc-trust-icon" aria-hidden="true"><Icon size={20} /></span>
          <div>
            <strong>{title}</strong>
            <p>{body}</p>
          </div>
        </div>
      ))}
    </section>
  );
}

function StickyBookingCard({ service, price, actions, visual, hasWorkflow }) {
  const primary = actions[0];
  const locations = service.details?.locations?.map(code => SERVICE_LOCATION_LABELS[code]).filter(Boolean).join(' · ');
  return (
    <aside className="pwc-svc-sticky-aside" aria-label="Tóm tắt đặt dịch vụ">
      <div className="pwc-svc-sticky-card">
        <div className="pwc-svc-sticky-head">
          <ServicePhoto visual={visual} compact />
          <div>
            <strong>{service.name}</strong>
            <span className="pwc-svc-sticky-price">{price ?? 'Chưa công bố'}</span>
          </div>
        </div>
        <ul className="pwc-svc-sticky-meta">
          <li><PawPrint size={15} aria-hidden="true" /><span>{service.species.map(code => SPECIES[code]).join(' và ')}</span></li>
          {locations && <li><MapPin size={15} aria-hidden="true" /><span>{locations}</span></li>}
          {service.details?.durationMinutes && <li><Clock3 size={15} aria-hidden="true" /><span>{service.details.durationMinutes} phút / buổi</span></li>}
        </ul>
        <div className="pwc-svc-sticky-jumps">
          <a href="#scope-section">Phạm vi</a>
          {hasWorkflow && <a href="#care-workflow">Quy trình</a>}
          <a href="#pricing">Bảng giá</a>
        </div>
        {primary ? (
          <Link className="pwc-button pwc-button-primary pwc-svc-sticky-cta" to={primary.to}>
            Tiến hành đặt lịch
            <ArrowRight size={17} aria-hidden="true" />
          </Link>
        ) : (
          <Link className="pwc-button pwc-button-light pwc-svc-sticky-cta" to="/contact">
            Liên hệ tư vấn
          </Link>
        )}
      </div>
    </aside>
  );
}

function OtherServices({ service, services, navigationState }) {
  const byCode = new Map(services.map(item => [item.code, item]));
  const cards = SERVICE_GROUPS.flatMap(({ label, codes }) => {
    const target = codes.includes(service.code) ? service : codes.map(code => byCode.get(code)).find(Boolean);
    return target ? [{ label, target, visual: serviceVisual(target, { allowGeneric: true }) }] : [];
  });
  if (!cards.length) return null;
  return (
    <nav className="pwc-detail-section pwc-other-services" aria-labelledby="pwc-other-services-title">
      <div className="pwc-section-heading-row">
        <h2 id="pwc-other-services-title">Dịch vụ khác</h2>
        <span className="pwc-section-sub">Khám phá thêm nhóm dịch vụ chăm sóc tại PawWorldCare</span>
      </div>
      <ul className="pwc-other-services-grid">
        {cards.map(({ label, target, visual }) => {
          const cardPrice = formatCatalogPrice(target.price);
          const isCurrent = target.id === service.id;
          return (
            <li key={target.id} className={'pwc-other-service-card' + (isCurrent ? ' is-current' : '')}>
              <ServicePhoto visual={visual} compact />
              <div className="pwc-other-service-body">
                <div className="pwc-other-service-title">
                  <Link to={serviceDetailPath(target.id)} state={navigationState} aria-current={isCurrent ? 'page' : undefined}>
                    {label}
                  </Link>
                </div>
                <p className="pwc-other-service-name">{target.name}</p>
                {cardPrice && <span className="pwc-other-service-price">{cardPrice}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function DetailCard({ title, icon: Icon, tone, items, emptyText }) {
  if (!items.length && !emptyText) return null;
  return (
    <article className={'pwc-scope-card pwc-scope-card--' + tone}>
      <div className="pwc-scope-card-head">
        <span className="pwc-scope-card-icon" aria-hidden="true"><Icon size={18} /></span>
        <h3>{title}</h3>
      </div>
      {items.length > 0 ? (
        <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
      ) : (
        <p>{emptyText}</p>
      )}
    </article>
  );
}

function ServiceScope({ service, exclusions }) {
  const scope = service.scope.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const preparation = service.details?.preparation?.filter(text => text.trim()) ?? [];
  return (
    <section className="pwc-detail-section" id="scope-section" aria-labelledby="pwc-detail-scope-title">
      <h2 id="pwc-detail-scope-title">Phạm vi dịch vụ và giới hạn</h2>
      <div className="pwc-detail-scope">
        <DetailCard
          title="Công việc thực hiện"
          icon={CheckCircle2}
          tone="included"
          items={scope}
          emptyText="Phạm vi chi tiết chưa được công bố."
        />
        <DetailCard
          title="Chủ nuôi cần chuẩn bị"
          icon={Backpack}
          tone="prep"
          items={preparation}
        />
        <DetailCard
          title="Ngoài phạm vi dịch vụ"
          icon={Ban}
          tone="excluded"
          items={exclusions}
        />
      </div>
    </section>
  );
}

function ServiceTasks({ tasks }) {
  return (
    <section className="pwc-detail-section pwc-detail-tasks" aria-labelledby="pwc-detail-tasks-title">
      <h2 id="pwc-detail-tasks-title">Việc trong mỗi buổi</h2>
      <ul className="pwc-detail-task-list">
        {tasks.map((task, index) => (
          <li key={index}>
            <CheckCircle2 size={18} aria-hidden="true" />
            <span>{task.label}</span>
            {task.required && <span className="pwc-detail-task-badge"><span className="pwc-visually-hidden"> · </span>Bắt buộc</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ServicePricing({ price, service, actions, generalBooking }) {
  return (
    <section className="pwc-detail-section pwc-detail-pricing" id="pricing" tabIndex={-1} aria-labelledby="pwc-detail-pricing-title">
      <h2 id="pwc-detail-pricing-title">Giá và phụ phí</h2>
      <dl className="pwc-pricing-summary-grid">
        <div><dt>Giá tham khảo</dt><dd>{price ?? 'Chưa công bố'}</dd></div>
        <div>
          <dt>Giá cuối cùng</dt>
          <dd>{actions.length ? 'Xem báo giá theo thông tin đặt lịch trước khi xác nhận.' : 'Hỏi PawWorld để biết giá áp dụng cho nhu cầu của bạn.'}</dd>
        </div>
        {generalBooking && <div>
          <dt>Phụ phí và ưu đãi</dt>
          <dd>Thông tin của bé và số buổi có thể ảnh hưởng đến báo giá. Mức phụ phí và ưu đãi (nếu có) được hiển thị trong báo giá.</dd>
        </div>}
        {isShopGrooming(service) && <div>
          <dt>Đặt tại cửa hàng</dt>
          <dd>{service.groomingBookingEnabled === false ? 'Chưa mở đặt lịch trực tuyến.' : 'Xem báo giá theo thú cưng và lịch đã chọn tại cửa hàng.'}</dd>
        </div>}
      </dl>
      <ServicePriceDetails service={service} grooming={isShopGrooming(service)} generalBooking={generalBooking} />
    </section>
  );
}

function BookingSteps({ shopBooking, hasWorkflow }) {
  const steps = shopBooking ? SHOP_STEPS : hasWorkflow ? BOOKING_STEPS : BOOKING_STEPS.slice(0, 3);
  return (
    <section className="pwc-detail-section" id="booking-steps" tabIndex={-1} aria-labelledby="pwc-detail-steps-title">
      <h2 id="pwc-detail-steps-title">Các bước đặt lịch và theo dõi</h2>
      <ol className="pwc-detail-booking-steps" role="list">
        {steps.map(([title, description, StepIcon], index) => (
          <li key={title} id={index === 3 ? 'booking-report' : undefined} tabIndex={index === 3 ? -1 : undefined}>
            <div className="pwc-booking-step-head">
              <span className="pwc-booking-step-num" aria-hidden="true">{index + 1}</span>
              <StepIcon className="pwc-booking-step-icon" size={18} aria-hidden="true" />
            </div>
            <div><h3>{title}</h3><p>{description}</p></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ServiceDetails({ service, services }) {
  const { hash, state } = useLocation();
  useEffect(() => {
    const target = document.getElementById(hash.slice(1));
    if (target?.closest('.pwc-service-details-page')) target.scrollIntoView?.({ block: 'start' });
  }, [hash]);
  const { safety, exclusions, faq } = getPublicCopy(service);
  const actions = bookingActions(service, 'Đặt dịch vụ');
  const price = formatCatalogPrice(service.price);
  const visual = serviceVisual(service, { allowGeneric: false });
  const hasWorkflow = Boolean(service.careWorkflow?.steps.length);
  const shopBooking = actions[0]?.kind === 'SHOP' && actions.length === 1;
  const generalBooking = canBookOnline(service);
  const showAreas = !service.details?.locations || service.details.locations.some(location => location !== 'FACILITY');
  const hasExecutionSteps = Boolean(service.careWorkflow?.steps.some(step => step.phase === 'EXECUTION'));
  const showTasks = !hasExecutionSteps && service.tasks?.length > 0
    && Boolean(service.details?.locations?.some(location => location !== 'FACILITY'));
  return (
    <div className="pwc-page pwc-service-details-page pwc-cat-surface">
      <ServiceBackLink fallback="/services" className="pwc-action-link pwc-cat-back pwc-service-detail-back" />
      <ServiceHero service={service} actions={actions} price={price} showAreas={showAreas} visual={visual} />
      <TrustStrip hasWorkflow={hasWorkflow} generalBooking={generalBooking} />

      <div className="pwc-svc-detail-layout">
        <div className="pwc-svc-main-flow">
          <ServiceScope service={service} exclusions={exclusions} />
          {showTasks && <ServiceTasks tasks={service.tasks} />}
          {safety.length > 0 && (
            <section className="pwc-detail-section pwc-detail-safety" aria-labelledby="pwc-detail-safety-title">
              <span className="pwc-detail-safety-icon" aria-hidden="true"><ShieldAlert size={24} /></span>
              <div>
                <h2 id="pwc-detail-safety-title">Lưu ý an toàn và giới hạn chăm sóc</h2>
                <ul>{safety.map((item, index) => <li key={index}>{item}</li>)}</ul>
                {hasWorkflow && <a className="pwc-action-link" href="#care-workflow">Xem hướng dẫn trong quy trình chăm sóc</a>}
              </div>
            </section>
          )}
          {hasWorkflow && <ServiceCareWorkflow workflow={service.careWorkflow} />}
          <ServicePricing price={price} service={service} actions={actions} generalBooking={generalBooking} />
          {actions.length > 0 && <BookingSteps shopBooking={shopBooking} hasWorkflow={hasWorkflow} />}
          {isShopGrooming(service) && (
            <section className="pwc-detail-section pwc-shop-services-panel" aria-labelledby="pwc-shop-services-title">
              <h2 id="pwc-shop-services-title">Dịch vụ tại cửa hàng</h2>
              <ul className="pwc-shop-services-pills">{services.filter(isShopGrooming).map(item => (
                <li key={item.id}>
                  <Link to={serviceDetailPath(item.id)} state={state} aria-current={item.id === service.id ? 'page' : undefined}>{item.name}</Link>
                </li>
              ))}</ul>
            </section>
          )}
          {faq.length > 0 && (
            <section className="pwc-detail-section pwc-service-faq" aria-labelledby="pwc-detail-faq-title">
              <h2 id="pwc-detail-faq-title">Câu hỏi thường gặp</h2>
              <div className="pwc-faq-list">
                {faq.map(({ question, answer }, index) => (
                  <details key={index} className="pwc-faq-item">
                    <summary>{question}</summary>
                    <p>{answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>

        <StickyBookingCard
          service={service}
          price={price}
          actions={actions}
          visual={visual}
          hasWorkflow={hasWorkflow}
        />
      </div>

      <section className="pwc-detail-section pwc-detail-next" aria-labelledby="pwc-detail-next-title">
        <div>
          <h2 id="pwc-detail-next-title">{actions.length ? 'Đặt lịch cho bé' : 'Bạn cần tìm lịch phù hợp?'}</h2>
          <p>{actions.length ? 'Chọn thú cưng và thời gian để bắt đầu.' : 'Hỏi PawWorld về lịch phục vụ của dịch vụ này.'}</p>
        </div>
        <div className="pwc-service-detail-actions">
          <BookingActions actions={actions} fallback={<Link className="pwc-button pwc-button-primary" to="/contact">Liên hệ PawWorld</Link>} />
          {actions.length > 0 && <Link className="pwc-button pwc-button-light" to="/contact">Hỏi về dịch vụ</Link>}
        </div>
      </section>
      <OtherServices service={service} services={services} navigationState={state} />
    </div>
  );
}

function ServiceDetailsResource({ serviceId, loadCatalog }) {
  const loadDetails = useCallback(({ signal }) => loadCatalog({ signal, workflowFor: serviceId }), [loadCatalog, serviceId]);
  const catalog = useApiResource(loadDetails);
  const services = catalog.data?.services ?? [];
  const service = services.find(item => item.id === serviceId);
  const byCode = services.find(item => item.code === serviceId);
  if (catalog.status === 'success' && service) return <ServiceDetails service={service} services={services} />;
  if (catalog.status === 'success' && byCode) return <Navigate replace to={serviceDetailPath(byCode.id)} />;
  return (
    <div className="pwc-page pwc-service-details-page pwc-cat-surface">
      {catalog.status !== 'success' ? (
        <CatalogState resource={catalog} emptyTitle="Dịch vụ chưa sẵn sàng"
          emptyBody="Hãy quay lại danh mục để xem dịch vụ đang được công bố." />
      ) : (
        <div className="pwc-state-card" role="status">
          <h1>{catalog.data?.available ? 'Không tìm thấy dịch vụ' : 'Danh mục đang được cập nhật'}</h1>
          <p>{catalog.data?.available ? 'Dịch vụ này không nằm trong danh mục đang được công bố.' : 'Thông tin dịch vụ hiện chưa sẵn sàng.'}</p>
        </div>
      )}
      <p><ServiceBackLink fallback="/services" className="pwc-action-link" /></p>
    </div>
  );
}

export function ServiceDetailsPage({ loadCatalog = loadPublicCatalog }) {
  const { serviceId } = useParams();
  return <ServiceDetailsResource key={serviceId} serviceId={serviceId} loadCatalog={loadCatalog} />;
}
