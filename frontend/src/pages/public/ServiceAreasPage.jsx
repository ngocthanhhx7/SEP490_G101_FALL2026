import { useState } from 'react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { CatalogEmpty, CatalogState } from './PublicCatalog.jsx';
import { loadPublicServiceAreas } from '../../services/public-catalog-api.js';
import { filterServiceAreas } from '../../utils/service-area-search.js';

export function ServiceAreasPage({ loadAreas = loadPublicServiceAreas }) {
  const areas = useApiResource(loadAreas);
  const [search, setSearch] = useState('');
  const matches = filterServiceAreas(areas.data?.areas ?? [], search);

  return (
    <div className="pwc-page pwc-service-areas-page">
      <section className="pwc-page-intro" aria-labelledby="pwc-areas-title">
        <p className="pwc-eyebrow">Trước khi đặt lịch</p>
        <h1 id="pwc-areas-title">Vùng phục vụ</h1>
        <p className="pwc-lead">
          Tra cứu các phường, xã thuộc phạm vi phục vụ của Paw World Care.
        </p>
      </section>

      <section
        className="pwc-info-section"
        aria-labelledby="pwc-areas-section-title"
      >
        <div className="pwc-section-heading">
          <h2 id="pwc-areas-section-title">Khu vực phục vụ</h2>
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
    </div>
  );
}
