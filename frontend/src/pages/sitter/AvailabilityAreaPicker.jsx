import { useState } from 'react';
import { Button, Input, Select } from '../../components/ui/index.js';
import { MAX_SITTER_WORK_AREA_CODES } from './SitterWorkAreasPanel.jsx';

export function AvailabilityAreaPicker({ options, selectedCodes, onChange, disabled }) {
  const [search, setSearch] = useState(''), [province, setProvince] = useState(''), [page, setPage] = useState(0);
  const selected = new Set(selectedCodes);
  const byCode = new Map(options.map(row => [row.code, row]));
  const filtered = options.filter(row => row.level !== 'PROVINCE' && (!province || row.parentCode === province)
    && row.label.toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 30) - 1));
  function toggle(code, checked) {
    if (checked && (selected.size >= MAX_SITTER_WORK_AREA_CODES || !byCode.get(code)?.enabled)) return;
    const next = new Set(selectedCodes);
    if (checked) next.add(code); else next.delete(code);
    onChange([...next].sort());
  }
  return <fieldset className="availability-areas" disabled={disabled}>
    <legend>Khu vực phục vụ</legend>
    <p>Chọn khu vực Admin đã mở. Khu vực và giờ làm sẽ được lưu cùng lúc.</p>
    <div className="availability-areas__selected">
      <strong>Đang chọn phục vụ ({selected.size})</strong>
      {selected.size ? <ul>{selectedCodes.map(code => <li key={code}>
        {byCode.get(code)?.label ?? code}
        <button type="button" onClick={() => toggle(code, false)} aria-label={'Bỏ chọn ' + (byCode.get(code)?.label ?? code)}>×</button>
      </li>)}</ul> : <p>Không chọn khu vực nào: không nhận lời mời mới tại nhà hoặc ngoài trời.</p>}
    </div>
    <div className="availability-areas__filters">
      <Select label="Tỉnh, thành phố" value={province} onChange={e => { setProvince(e.target.value); setPage(0); }}>
        <option value="">Tất cả</option>{options.filter(row => row.level === 'PROVINCE').map(row => <option key={row.code} value={row.code}>{row.label}</option>)}
      </Select>
      <Input label="Tìm khu vực" type="search" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} placeholder="Tên xã, phường, khu vực" />
    </div>
    <p>Chọn tối đa {MAX_SITTER_WORK_AREA_CODES} khu vực. Có thể bỏ chọn khu vực đã tạm dừng.</p>
    <div className="availability-areas__options">
      {filtered.slice(currentPage * 30, (currentPage + 1) * 30).map(row => <label key={row.code}>
        <input type="checkbox" checked={selected.has(row.code)} disabled={!selected.has(row.code) && (!row.enabled || selected.size >= MAX_SITTER_WORK_AREA_CODES)}
          onChange={e => toggle(row.code, e.target.checked)} /><span>{row.label}{!row.enabled && ' · Đã tạm dừng'}</span>
      </label>)}
      {!filtered.length && <p>Không tìm thấy khu vực phù hợp.</p>}
    </div>
    {filtered.length > 30 && <div className="availability-areas__pages">
      <Button variant="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Trang trước</Button>
      <span>{currentPage + 1}/{Math.ceil(filtered.length / 30)}</span>
      <Button variant="secondary" disabled={(currentPage + 1) * 30 >= filtered.length} onClick={() => setPage(currentPage + 1)}>Trang sau</Button>
    </div>}
  </fieldset>;
}
