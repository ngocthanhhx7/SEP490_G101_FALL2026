import { ProjectionPage } from '../dashboards/ProjectionPage.jsx';
import { sitterListApi } from '../../services/sitter-list-api.js';
import { SitterDirectoryRatings } from './SitterDirectoryRatings.jsx';
import { StaffServiceAreas } from '../../components/common/StaffServiceAreas.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { loadPublicServiceAreas } from '../../services/public-catalog-api.js';
import { sitterAreaLabel } from '../../utils/sitter-area-label.js';

export function SitterListPage({ api = sitterListApi, loadAreas = loadPublicServiceAreas }) {
  const catalog = useApiResource(loadAreas);
  const names = new Map((catalog.data?.areas ?? []).map(area => [area.id, area.name]));
  const areaName = code => sitterAreaLabel({ areaCode: code, areaLabel: names.get(code) });
  return <ProjectionPage api={api} kind="sitter-list" roles={["CUSTOMER", "STAFF", "ADMIN"]}
    title="Danh sách người chăm sóc" description="Tìm hiểu hồ sơ người chăm sóc; lựa chọn không đảm bảo đã nhận lịch." filterDates={false} searchable={true}
    renderAreas={areas => <StaffServiceAreas areas={areas} areaName={areaName} />} RatingDetails={SitterDirectoryRatings} />;
}
