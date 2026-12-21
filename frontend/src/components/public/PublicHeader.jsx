import { SiteBrandMark } from '../ui/SiteBrandMark.jsx';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, ShoppingCart, X } from 'lucide-react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useOptionalProductCart } from '../../contexts/ProductCartContext.jsx';
import { AvatarMenu } from '../common/AvatarMenu.jsx';
import { NotificationBell } from '../common/NotificationBell.jsx';
import { primaryRole } from '../../utils/role-access.js';

const links = [
  ['Trang chủ', '/'],
  ['Sản phẩm', '/products'],
  ['Dịch vụ', '/services'],
  ['Về chúng tôi', '/about'],
  ['Liên hệ', '/contact'],
];

export function PublicHeader({ notificationTo } = {}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchInput = useRef(null);
  const searchTrigger = useRef(null);
  const session = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const role = primaryRole(session.user);
  const signedIn = session.status === 'authenticated';
  const productCart = useOptionalProductCart();
  useEffect(() => { setMenuOpen(false); setSearchOpen(false); }, [location.key]);
  useEffect(() => { if (searchOpen) searchInput.current?.focus(); }, [searchOpen]);

  function closeMenu() {
    setMenuOpen(false);
  }

  return <header className="pwc-public-header">
    <div className="pwc-public-header-inner">
      <button
        className="pwc-menu-toggle"
        type="button"
        aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'}
        aria-expanded={menuOpen}
        aria-controls="pwc-public-navigation"
        onClick={() => setMenuOpen((open) => !open)}
      >
        {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
      </button>
      <Link className="pwc-public-brand" to="/" onClick={closeMenu} aria-label="PawWorldCare — Trang chủ">
        <SiteBrandMark />
      </Link>
      <nav
        className={'pwc-public-navigation' + (menuOpen ? ' is-open' : '')}
        id="pwc-public-navigation"
        aria-label="Điều hướng chính"
      >
        {links.map(([label, to]) => <Link key={label} to={to} onClick={closeMenu}
          aria-current={location.pathname === to && !location.hash ? 'page' : undefined}>{label}</Link>)}
        <Link className="pwc-mobile-install-link" to="/install" onClick={closeMenu}>Cài ứng dụng</Link>
        {menuOpen && !signedIn && <div className="pwc-mobile-auth">
          <Link className="pwc-auth-login" to="/sign-in" onClick={closeMenu}>Đăng nhập</Link>
          <Link className="pwc-auth-register" to="/register" onClick={closeMenu}>Đăng ký</Link>
        </div>}
      </nav>
      <div className={signedIn ? "pwc-header-actions pwc-header-actions--signed-in" : "pwc-header-actions"}>
        {<Link className="pwc-cart-link" to="/customer/cart"
          aria-label={productCart.lineCount ? `Giỏ hàng, ${productCart.lineCount} sản phẩm` : 'Giỏ hàng'}>
          <ShoppingCart aria-hidden="true" size={20} />
          {productCart.lineCount > 0 && <span className="pwc-cart-link-badge" aria-hidden="true">{productCart.lineCount}</span>}
        </Link>}
        {signedIn && <NotificationBell to={notificationTo} />}
        {signedIn
          ? <AvatarMenu user={session.user} role={role} iconOnly customerNavigation={role === 'CUSTOMER'}
              notificationTo="/account/notifications"
              onLogout={async () => { await session.logout(); navigate('/', { replace: true }); }} />
          : <><Link className="pwc-auth-login" to="/sign-in" onClick={closeMenu}>Đăng nhập</Link>
              <Link className="pwc-auth-register" to="/register" onClick={closeMenu}>Đăng ký</Link></>}
        <button type="button" className="pwc-search-toggle" ref={searchTrigger} aria-label="Tìm kiếm dịch vụ"
          aria-expanded={searchOpen} aria-controls="pwc-header-search" onClick={() => setSearchOpen(value => !value)}>
          <img src="/assets/figma-public/header-Container1.svg" alt="" />
        </button>
      </div>
    </div>
    {searchOpen && <form className="pwc-header-search" id="pwc-header-search" role="search"
      onKeyDown={event => { if (event.key === 'Escape') { setSearchOpen(false); searchTrigger.current?.focus(); } }}
      onSubmit={event => { event.preventDefault(); navigate('/services?q=' + encodeURIComponent(query.trim()), { state: { scrollToTop: true } }); }}>
      <label htmlFor="pwc-site-search">Tìm dịch vụ cho bé</label>
      <input id="pwc-site-search" ref={searchInput} type="search" maxLength={120} value={query}
        onChange={event => setQuery(event.target.value)} placeholder="Dắt chó đi dạo, chăm sóc mèo…" />
      <button className="pwc-button pwc-button-primary" type="submit">Tìm kiếm</button>
    </form>}
  </header>;
}
