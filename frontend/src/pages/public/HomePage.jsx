import { Link } from 'react-router-dom';
import { useState } from 'react';
import { ArrowRight, HeartHandshake, MapPin, Utensils, ShoppingBag, PackageCheck } from 'lucide-react';
import { Button } from '../../components/ui/index.js';
import { HomeProductPreview } from '../../components/product/HomeProductPreview.jsx';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { CatalogState, CatalogEmpty, PublicServiceCards } from './PublicCatalog.jsx';
import { loadPublicCatalog } from '../../services/public-catalog-api.js';

const a = '/assets/figma-public/';
const homeShortcuts = [
  [HeartHandshake, 'Dịch vụ chăm sóc', 'Tìm dịch vụ phù hợp cho bé', '/services'],
  [ShoppingBag, 'Cửa hàng', 'Thức ăn và đồ dùng mỗi ngày', '/products'],
  [MapPin, 'Vùng phục vụ', 'Xem các khu vực Paw phục vụ', '/service-areas']
];
const illustrations = [
  {
    image: 'home-Image659.webp',
    title: 'Ghé thăm & chơi cùng Pet',
    description:
      'Ghé nhà kiểm tra tình hình và chơi cùng chú hoặc mèo của bạn.',
    species: 'Chó & mèo',
    term: 'chăm sóc'
  },
  {
    image: 'home-Image658.webp',
    title: 'Dắt chó đi dạo',
    description: 'Cho chó đi dạo cùng người chăm sóc của PawWorld.',
    species: 'Chỉ dành cho chó',
    term: 'dắt chó'
  },
  {
    image: 'home-Image660.webp',
    title: 'Đưa thú cưng đến lịch hẹn thú y',
    description:
      'Đưa thú cưng đến lịch hẹn thú y theo thông tin khách cung cấp.',
    species: 'Chó & mèo',
    term: 'thú y'
  }
];
const benefits = [
  [
    HeartHandshake,
    'Ghé thăm & chơi cùng bé',
    'Cho bé thêm sự quan tâm khi bạn bận hoặc vắng nhà.',
    'cream'
  ],
  [
    Utensils,
    'Thức ăn cho bữa ngon mỗi ngày',
    'Khám phá thức ăn cho chó, mèo; xem thông tin và giá trước khi chọn mua.',
    'mint'
  ],
  [
    ShoppingBag,
    'Đồ dùng cho bé',
    'Phụ kiện cho bé vui chơi và sinh hoạt mỗi ngày.',
    'mint'
  ],
  [
    PackageCheck,
    'Nhận hàng thuận tiện',
    'Theo dõi đơn hàng, nhận tại cửa hàng hoặc giao tận nhà.',
    'cream'
  ]
];
const stories = [
  [
    'home-Image661.webp',
    'Những ngày bận rộn, mình mong bé vẫn được đi dạo và có người quan tâm đúng giờ.',
    'Chị Lan & Bơ',
    'Quận 7, HCM',
    'pink'
  ],
  [
    'home-Image662.webp',
    'Miu thích ở trong không gian quen thuộc. Mình muốn gửi lời dặn riêng cho người chăm sóc.',
    'Anh Minh & Miu',
    'Đống Đa, HN',
    'green'
  ],
  [
    'home-Image663.webp',
    'Một vài tấm ảnh và ghi chú sau lượt chăm sóc giúp mình yên tâm hơn khi xa bé.',
    'Bạn Vy & Sữa',
    'Thủ Đức, HCM',
    'purple'
  ]
];
function Paw({ className = '', file = 'home-Frame2147225474.svg' }) {
  return (
    <img
      className={'pwc-design-paw ' + className}
      src={a + file}
      alt=""
      loading="lazy"
    />
  );
}
export function HomePage({ loadCatalog = loadPublicCatalog, productApi }) {
  const session = useSession({ optional: true });
  const signedIn = session.status === 'authenticated';
  const [browse, setBrowse] = useState('services');
  const catalog = useApiResource(loadCatalog);
  const services =
    catalog.status === 'success' && catalog.data?.available
      ? catalog.data.services
      : [];
  const featured = ['home-care', 'dog-walking', 'pet-bathing'].map(code => services.find(service => service.code === code)).filter(Boolean);
  const homeServices = [...featured, ...services.filter(service => !featured.includes(service))].slice(0, 3);
  return (
    <div className="pwc-home-design">
      <section
        className="pwc-design-hero-wrap"
        aria-labelledby="pwc-home-title"
      >
        <div className="pwc-design-hero">
          <div className="pwc-design-hero-copy">
            <h1 id="pwc-home-title">
              Chăm pet tận nhà, theo lịch của bạn
            </h1>
            <p>
              Đặt lịch chăm sóc tại nhà, dắt chó đi dạo và mua đồ dùng cho bé.
            </p>
            <div className="pwc-design-actions">
              <Link className="pwc-design-button" to={signedIn ? '/services' : '/sign-in'}
                state={signedIn ? undefined : { from: '/services' }}>
                Đặt dịch vụ ngay
              </Link>
              <Link
                className="pwc-design-button pwc-design-button-white"
                to="/products"
              >
                Khám phá sản phẩm
              </Link>
            </div>
            {!signedIn && <Button as={Link} variant="secondary" className="pwc-home-booking-resume" to="/sign-in"
              state={{ from: '/account/bookings' }}>Đăng nhập để theo dõi</Button>}
          </div>
          <figure className="pwc-design-hero-art">
            <div className="pwc-design-hero-frame">
              <img
                src={a + 'home-Image656.webp'}
                alt="Chú chó vàng giơ chân, đội mũ và mặc áo đen"
                fetchPriority="high"
              />
            </div>
          </figure>
        </div>
      </section>
      <nav className="pwc-home-shortcuts" aria-label="Khám phá Paw World Care">
        {homeShortcuts.map(([Icon, title, description, href]) => (
          <Link key={href} to={href}>
            <Icon size={22} aria-hidden="true" />
            <span><strong>{title}</strong><small>{description}</small></span>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        ))}
      </nav>
      <section
        className="pwc-design-benefits pwc-design-section"
        aria-labelledby="pwc-benefits-title"
      >
        <header className="pwc-design-section-heading">
          <h2 id="pwc-benefits-title">Chăm bé chu đáo, mua sắm thuận tiện</h2>
          <p>
            Từ một buổi chăm sóc đến bữa ăn và đồ dùng mỗi ngày,
            PawWorld đồng hành cùng bạn trong những điều bé cần.
          </p>
        </header>
        <div className="pwc-design-benefit-grid">
          <div className="pwc-design-benefit-side">
            {benefits.slice(0, 2).map(([Icon, title, text, color]) => (
              <article
                key={title}
                className={'pwc-design-benefit pwc-design-benefit-' + color}
              >
                <Icon className="pwc-benefit-icon" size={34} aria-hidden="true" />
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
          <img
            className="pwc-design-benefit-photo"
            src={a + 'home-Image657.webp'}
            alt="Chó vàng được dắt đi dạo cạnh người chăm sóc"
            loading="lazy"
          />
          <div className="pwc-design-benefit-side">
            {benefits.slice(2).map(([Icon, title, text, color]) => (
              <article
                key={title}
                className={'pwc-design-benefit pwc-design-benefit-' + color}
              >
                <Icon className="pwc-benefit-icon" size={34} aria-hidden="true" />
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section
        className="pwc-design-steps pwc-design-section"
        aria-labelledby="pwc-steps-title"
      >
        <Paw />
        <Paw className="pwc-design-paw-lower" file="home-Frame2147225471.svg" />
        <h2 id="pwc-steps-title">Đặt lịch chăm sóc bé thật dễ dàng</h2>
        <ol>
          {[
            [
              'Chọn dịch vụ & thú cưng',
              'Ghé thăm, chơi cùng bé, dắt chó đi dạo hoặc đưa bé đến lịch hẹn thú y.'
            ],
            [
              'Chọn lịch & gửi dặn dò',
              'Nhập địa chỉ, thời gian và lưu ý chăm sóc riêng cho bé.'
            ],
            [
              'Theo dõi & nhận báo cáo',
              'Xem trạng thái lượt chăm sóc xem checklist, ảnh và ghi chú sau khi hoàn tất.'
            ]
          ].map(([title, text], i) => (
            <li key={title}>
              <span>{i + 1}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>
      <section
        className="pwc-design-services pwc-design-section"
        id="services"
        aria-labelledby="pwc-services-title"
      >
        <header>
          <div>
            <h2 id="pwc-services-title">{browse === 'services' ? 'Dịch vụ có sẵn' : 'Sản phẩm cho bé'}</h2>
            <p>{browse === 'services' ? 'Chọn theo nhu cầu đặc biệt của bé yêu.' : 'Món ăn và đồ dùng cho những ngày bên nhau.'}</p>
          </div>
          <Link to={browse === 'services' ? '/services' : '/products'}>{browse === 'services' ? 'Xem tất cả dịch vụ' : 'Xem tất cả sản phẩm'}</Link>
        </header>
        <div className="pwc-home-browse" role="group" aria-label="Khám phá PawWorld">
          <button type="button" aria-pressed={browse === 'services'} onClick={() => setBrowse('services')}>Dịch vụ</button>
          <button type="button" aria-pressed={browse === 'products'} onClick={() => setBrowse('products')}>Sản phẩm</button>
        </div>
        {browse === 'products' ? <HomeProductPreview api={productApi} /> : <>
        {services.length > 0 ? <PublicServiceCards services={homeServices} actionLabel="Đặt ngay" /> : <div className="pwc-design-service-grid">
          {illustrations.map(
            (service, i) => {
              const visual = illustrations[i];
              return (
                <article
                  className="pwc-design-service-card"
                  key={service.id ?? service.title}
                >
                  <img
                    src={a + visual.image}
                    alt={visual.title}
                    loading="lazy"
                  />
                  <h3>
                    {service.id ? (
                      <Link to={'/services/' + encodeURIComponent(service.id)}>
                        {service.name}
                      </Link>
                    ) : (
                      service.title
                    )}
                  </h3>
                  <p>{service.description}</p>
                  <div>
                    <strong>
                      {service.id
                        ? service.species
                            .map((value) => (value === 'DOG' ? 'Chó' : 'Mèo'))
                            .join(' & ')
                        : service.species}
                    </strong>
                    <Link
                      to={
                        service.id
                          ? '/services/' + encodeURIComponent(service.id)
                          : '/services?q=' + encodeURIComponent(service.term)
                      }
                    >
                      {service.id ? 'Đặt ngay' : 'Khám phá'}
                    </Link>
                  </div>
                </article>
              );
            }
          )}
        </div>}
        {!services.length && (
          <div className="pwc-design-catalog-state">
            {catalog.status === 'success' && !catalog.data?.available ? (
              <CatalogEmpty
                title="Danh mục đang được cập nhật"
                body="Hình ảnh gợi ý ở trên; xem danh mục để kiểm tra dịch vụ hiện hành."
              />
            ) : (
              <CatalogState
                resource={catalog}
                emptyTitle="Chưa có dịch vụ được công bố"
                emptyBody="Các thẻ trên giới thiệu nhu cầu chăm sóc; chỉ dịch vụ được công bố mới có thể đặt."
              />
            )}
          </div>
        )}
        </>}
      </section>
      <section
        className="pwc-design-about pwc-design-section"
        id="about"
        aria-labelledby="pwc-about-title"
      >
        <figure>
          <img
            src={a + 'home-Image650.webp'}
            alt="Ba chú mèo nằm trong chiếc hộp ở nhà"
            loading="lazy"
          />
          <span>
            <img src={a + 'home-Container4.svg'} alt="" />
          </span>
        </figure>
        <div>
          <h2 id="pwc-about-title">
            “Bé ở nhà thân quen,
            <br />
            bạn yên tâm chăm lo”
          </h2>
          <p>
            PawWorld giúp bạn đặt lịch ghé thăm và chơi cùng bé, dắt chó đi dạo
            hoặc đưa thú cưng đến lịch hẹn thú y. Bạn dễ dàng chọn dịch vụ phù
            hợp với nhu cầu của bé và lịch trình của mình. Cửa hàng PawWorld
            có thêm thức ăn, đồ dùng và phụ kiện cho những ngày chăm bé tại nhà.
          </p>
          <div className="pwc-design-about-points">
            <div>
              <h3>Thân quen</h3>
              <p>Bé ở trong không gian quen thuộc.</p>
            </div>
            <div>
              <h3>Uy tín</h3>
              <p>Xem checklist, ảnh và ghi chú của người chăm sóc.</p>
            </div>
          </div>
          <Link className="pwc-design-button" to="/about">
            Tìm hiểu về chúng tôi
          </Link>
        </div>
        <Paw file="home-Frame2147225477.svg" />
      </section>
      <section
        className="pwc-design-stories pwc-design-section"
        id="stories"
        aria-labelledby="pwc-stories-title"
      >
        <h2 id="pwc-stories-title">Chia sẻ từ cộng đồng PawWorld</h2>
        <div className="pwc-design-story-grid">
          {stories.map(([image, quote, name, place, color]) => (
            <article
              key={name}
              className={'pwc-design-story pwc-design-story-' + color}
            >
              <img
                src={a + image}
                alt={'Thú cưng trong câu chuyện của ' + name}
                loading="lazy"
              />
              <blockquote>“{quote}”</blockquote>
              <div>
                <span aria-hidden="true" />
                <p>
                  <strong>{name}</strong>
                  <small>{place}</small>
                </p>
              </div>
            </article>
          ))}
        </div>
        <div
          className="pwc-design-tape pwc-design-tape-left"
          aria-hidden="true"
        >
          <img src={a + 'home-Vector2.svg'} alt="" />
          <span>
            <img src={a + 'home-Group3.svg'} alt="" />
          </span>
        </div>
        <div
          className="pwc-design-tape pwc-design-tape-right"
          aria-hidden="true"
        >
          <img src={a + 'home-Vector1.svg'} alt="" />
          <span>
            <img src={a + 'home-Group1.svg'} alt="" />
          </span>
        </div>
        <p className="pwc-design-story-note">
          Câu chuyện minh họa từ PawWorld.
        </p>
      </section>
    </div>
  );
}
