import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowUpRight, Clock3, Mail, MapPin, Phone } from 'lucide-react';
import { useStorefrontDirectory } from '../../contexts/StorefrontDirectoryContext.jsx';
import './storefront-locations.css';

const networks = [['zalo', 'Zalo'], ['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['instagram', 'Instagram']];

export function StorefrontLocations({ onMessage }) {
  const { branches = [], contacts = {}, status } = useStorefrontDirectory();
  const { hash } = useLocation();
  const section = useRef(null);

  useEffect(() => {
    if (hash !== '#storefront-directory' || !['ready', 'error'].includes(status)) return undefined;
    const frame = window.requestAnimationFrame(() => section.current?.parentElement?.scrollIntoView?.({ block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [hash, status]);

  if (status === 'idle') return null;
  const socials = networks.filter(([key]) => contacts[key]);
  const hasChannels = Boolean(contacts.phone || contacts.email || socials.length);

  return <section ref={section} className="pwc-storefront-locations pwc-contact-container" aria-labelledby="storefront-directory-title">
    <div className="pwc-storefront-location-main">
      <h2 id="storefront-directory-title">Cửa hàng và chi nhánh</h2>
      {status === 'loading' && <p className="pwc-storefront-location-state" role="status">Đang tải địa chỉ cửa hàng…</p>}
      {status === 'error' && <p className="pwc-storefront-location-state" role="status">Chưa tải được địa chỉ. Bạn vẫn có thể gửi lời nhắn.</p>}
      {status === 'ready' && branches.length === 0 && <p className="pwc-storefront-location-state">Địa chỉ cửa hàng chưa được công bố.</p>}
      {branches.length > 0 && <ul className="pwc-storefront-location-list">
        {branches.map(branch => <li className="pwc-storefront-location" key={branch.name}>
          <span className="pwc-storefront-location-icon"><MapPin size={19} aria-hidden="true" /></span>
          <div className="pwc-storefront-location-copy">
            <h3>{branch.name}</h3>
            <p>{branch.address}</p>
            {branch.hours && <p className="pwc-storefront-location-hours"><Clock3 size={15} aria-hidden="true" />
              <span><span className="pwc-visually-hidden">Giờ hoạt động </span>{branch.hours}</span></p>}
          </div>
          {branch.mapUrl && <a className="pwc-storefront-location-direction" href={branch.mapUrl}
            target="_blank" rel="noopener noreferrer" aria-label={'Chỉ đường đến ' + branch.name}>
            Chỉ đường <ArrowUpRight size={16} aria-hidden="true" />
          </a>}
        </li>)}
      </ul>}
    </div>
    <aside className="pwc-storefront-channel" aria-labelledby="storefront-channel-title">
      <h3 id="storefront-channel-title">Liên hệ trực tiếp</h3>
      {hasChannels && <div className="pwc-storefront-channel-actions">
        {contacts.phone && <a className="pwc-storefront-channel-link" href={'tel:' + contacts.phone.replace(/[ ()-]/g, '')}>
          <Phone size={18} aria-hidden="true" /><span><strong>Điện thoại</strong><span>{contacts.phone}</span></span>
        </a>}
        {contacts.email && <a className="pwc-storefront-channel-link" href={'mailto:' + contacts.email}>
          <Mail size={18} aria-hidden="true" /><span><strong>Email</strong><span>{contacts.email}</span></span>
        </a>}
        {socials.length > 0 && <div className="pwc-storefront-channel-socials">
          {socials.map(([key, label]) => <a className="pwc-storefront-location-direction" key={key} href={contacts[key]}
            target="_blank" rel="noopener noreferrer">{label} <ArrowUpRight size={15} aria-hidden="true" /></a>)}
        </div>}
      </div>}
      {!hasChannels && status !== 'loading' && <p>Để lại lời nhắn để đội ngũ hỗ trợ phản hồi qua email.</p>}
      {onMessage
        ? <button className="pwc-button pwc-button--secondary pwc-storefront-message-jump" type="button" onClick={onMessage}>Viết lời nhắn</button>
        : <a className="pwc-button pwc-button--secondary pwc-storefront-message-jump" href="#send-message">Viết lời nhắn</a>}
    </aside>
  </section>;
}
