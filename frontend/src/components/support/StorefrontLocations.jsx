import { MapPin, Phone, Mail } from 'lucide-react';
import { useStorefrontDirectory } from '../../contexts/StorefrontDirectoryContext.jsx';
import './storefront-support.css';

export function StorefrontLocations() {
  const { branches = [], contacts = {}, status } = useStorefrontDirectory();
  if (status === 'idle') return null;
  return <section className="pwc-storefront-locations pwc-contact-container"
    aria-labelledby="storefront-directory-title">
    <h2 id="storefront-directory-title"><MapPin aria-hidden="true" size={23} /> Cửa hàng và chi nhánh</h2>
    {status === 'loading' && <p role="status">Đang tải địa chỉ cửa hàng…</p>}
    {status === 'error' && <p role="status">Chưa tải được địa chỉ. Bạn có thể gửi lời nhắn ở trang này.</p>}
    {status === 'ready' && branches.length === 0 && <p>Địa chỉ cửa hàng chưa được công bố.</p>}
    <div className="pwc-storefront-location-grid">
      {branches.map(branch => <article key={branch.name}>
        <h3>{branch.name}</h3><p>{branch.address}</p>
        {branch.hours && <p>{branch.hours}</p>}
        {branch.mapUrl && <a className="pwc-button pwc-button--secondary" href={branch.mapUrl}
          target="_blank" rel="noopener noreferrer" aria-label={'Chỉ đường đến ' + branch.name}>Chỉ đường</a>}
      </article>)}
    </div>
    {(contacts.phone || contacts.email) && <div className="pwc-storefront-location-links">
      {contacts.phone && <a className="pwc-button pwc-button--secondary"
        href={'tel:' + contacts.phone.replace(/[ ()-]/g, '')}><Phone size={16} aria-hidden="true" /> {contacts.phone}</a>}
      {contacts.email && <a className="pwc-button pwc-button--secondary"
        href={'mailto:' + contacts.email}><Mail size={16} aria-hidden="true" /> {contacts.email}</a>}
    </div>}
  </section>;
}
