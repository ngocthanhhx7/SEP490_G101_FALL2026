import { Link } from 'react-router-dom';

import { useStorefrontDirectory } from '../../contexts/StorefrontDirectoryContext.jsx';

const a = '/assets/figma-public/';
export function PublicFooter({ policyReading = false }) {
  const { contacts = {}, branches = [] } = useStorefrontDirectory();
  const hasContactDetails = Boolean(contacts.phone || contacts.email);
  const hasBranches = branches.length > 0;
  const hasDirectory = hasContactDetails || hasBranches;
  return <footer className="pwc-public-footer" id="contact" aria-label="Paw World Care">
    <div className="pwc-public-footer-inner">
      <div className="pwc-footer-identity">
        <Link className="pwc-footer-wordmark" to="/" aria-label="PawWorldCare — Trang chủ">PawWorld<span className="pwc-brand-care">Care</span></Link>
        <p>Chăm sóc và mua sắm cho bé<br />Một nơi, thêm nhiều an tâm.</p>
        {(contacts.facebook || contacts.tiktok || contacts.instagram) &&
          <div className="pwc-footer-socials" role="group" aria-label="Mạng xã hội">
          {contacts.facebook && <a href={contacts.facebook} target="_blank" rel="noopener noreferrer" aria-label="Facebook">
            <img src={a + 'footer-IcBaselineFacebook.svg'} alt="" /></a>}
          {contacts.tiktok && <a href={contacts.tiktok} target="_blank" rel="noopener noreferrer" aria-label="TikTok">
            <img src={a + 'footer-Tiktok.svg'} alt="" /></a>}
          {contacts.instagram && <a className="pwc-footer-instagram" href={contacts.instagram}
            target="_blank" rel="noopener noreferrer" aria-label="Instagram">
            <img src={a + 'footer-Group1.svg'} alt="" className="pwc-instagram-color" />
            <img src={a + 'footer-Vector.svg'} alt="" className="pwc-instagram-dot" />
            <img src={a + 'footer-Vector1.svg'} alt="" className="pwc-instagram-lens" />
            <img src={a + 'footer-Vector2.svg'} alt="" className="pwc-instagram-outline" />
          </a>}
        </div>}
      </div>
      <nav className="pwc-footer-column" aria-label="Dịch vụ">
        <h2>DỊCH VỤ</h2>
        <Link to="/services?q=dắt chó" state={{ scrollToTop: true }}>Dắt chó đi dạo</Link>
        <Link to="/services/vet-escort">Đưa thú cưng đến lịch hẹn thú y</Link>
        <Link to="/services?q=chăm sóc" state={{ scrollToTop: true }}>Chăm sóc thú cưng tại nhà</Link>
      </nav>
      <nav className="pwc-footer-column" aria-label="Liên kết hỗ trợ">
        <h2>HỖ TRỢ</h2>
        <Link to="/about">Về chúng tôi</Link>
        <Link to="/products">Sản phẩm</Link><Link className="pwc-footer-contact" to="/contact">Liên hệ</Link>
        <Link to="/sitter/apply">Trở thành Pet Sitter</Link>
        <Link to="/install">Cài ứng dụng</Link>
      </nav>
      <nav className="pwc-footer-column" aria-label="Trang chính sách">
        <h2>CHÍNH SÁCH</h2>
        <Link to="/service-areas" state={{ scrollToTop: true }}>Vùng phục vụ</Link>
        <Link to="/service-policies" state={{ scrollToTop: true }}>Chính sách dịch vụ</Link>
        <Link to="/policies/purchase" state={{ scrollToTop: true }}>Chính sách mua hàng</Link>
        {!policyReading && <Link to="/policies" state={{ scrollToTop: true }}>Tất cả chính sách</Link>}
        <Link to="/policies/terms" state={{ scrollToTop: true }}>Điều khoản sử dụng</Link>
        <Link to="/policies/privacy" state={{ scrollToTop: true }}>Chính sách bảo mật</Link>
      </nav>
      {hasDirectory && <section className="pwc-footer-directory" aria-label="Liên hệ và cửa hàng">
        {hasContactDetails && <div className="pwc-footer-contact-details">
          <h2>LIÊN HỆ</h2>
          {contacts.phone && <a href={'tel:' + contacts.phone.replace(/[ ()-]/g, '')}>{contacts.phone}</a>}
          {contacts.email && <a href={'mailto:' + contacts.email}>{contacts.email}</a>}
        </div>}
        {hasBranches && <div className="pwc-footer-branches">
          <h2>CỬA HÀNG</h2>
          <ul className="pwc-footer-branch-list">
            {branches.map(branch => <li key={branch.name}>
              <strong>{branch.name}</strong>
              <span>{branch.address}</span>
            </li>)}
          </ul>
        </div>}
      </section>}
      <div className="pwc-footer-bottom"><p>© 2026 Paw World Care. Mọi quyền được bảo lưu.</p></div>
    </div>
  </footer>;
}
