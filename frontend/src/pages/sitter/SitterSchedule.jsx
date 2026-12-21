import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { Button, Notice } from '../../components/ui/index.js';
import { formatOfferRemaining } from '../../utils/sitter-offer-format.js';
import { todaysVisits, waitingOffers } from '../../utils/sitter-dashboard.js';
import './sitter-schedule-overview.css';

const labels = { ASSIGNED: 'Đã phân công', IN_PROGRESS: 'Đang chăm sóc', COMPLETED: 'Hoàn thành' };
const time = (value, date = false) => new Date(value).toLocaleString('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
  ...(date && { day: '2-digit', month: '2-digit', year: 'numeric' })
});

function OfferList({ data, userId }) {
  const [tick, setTick] = useState(Date.now);
  useEffect(() => {
    if (!data.items.length) return undefined;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [data]);
  const now = Date.parse(data.serverNow) + Math.max(0, tick - data.receivedAt);
  const offers = waitingOffers(data.items, userId, now);
  if (!offers.length) return <p>Không có lời mời chờ trả lời.</p>;
  return <ul>{offers.map(offer => <li key={offer.id}>
    <div>
      <strong>{offer.serviceName}</strong>
      <span>{time(offer.startAt, true)} – {time(offer.endAt)} · {offer.areaLabel || offer.areaCode}</span>
      <span>{offer.pets.map(pet => pet.name).join(', ')}</span>
    </div>
    <div className="sitter-overview__response">
      <strong>{formatOfferRemaining(offer.deadline, now)}</strong>
      <Link className="pwc-button pwc-button--secondary" to={'/sitter/invitations?offerId=' + offer.id}>Xem</Link>
    </div>
  </li>)}</ul>;
}

function Offers({ api, userId }) {
  const response = useApiResource(api.waitingOffers);
  return <section aria-label="Lời mời chờ trả lời">
    <h2>Lời mời chờ trả lời</h2>
    {response.status === 'success' ? <OfferList data={response.data} userId={userId} />
      : response.status === 'loading' ? <p>Đang tải lời mời…</p>
        : <Notice state="error" title="Chưa tải được lời mời" action={<Button onClick={response.retry}>Thử lại</Button>} />}
  </section>;
}

function Visits({ items, today = false }) {
  if (!items.length) return <p>{today ? 'Không có buổi hôm nay.' : 'Không có buổi sắp tới.'}</p>;
  return <ul>{items.map(row => <li key={row.id}>
    <Link to={'/sitter/visits/' + row.id} className="sitter-overview__visit">
      <strong>{time(row.startsAt, !today)}{row.endsAt && ' – ' + time(row.endsAt)}</strong>
      {Number.isInteger(row.travelMinutes) && <span>Di chuyển từ buổi trước khoảng {row.travelMinutes} phút</span>}
      {today && row.state !== 'COMPLETED'
        ? <div><strong>{row.customerName}</strong><span>{row.serviceAddress}</span></div>
        : <div><strong>{row.serviceName}</strong></div>}
      <span className={'workspace-status workspace-status--' + row.state}>{labels[row.state]}</span>
    </Link>
  </li>)}</ul>;
}

export function SitterSchedule({ api, data }) {
  const { user } = useSession();
  const schedule = data.schedule;
  return <div className="sitter-overview">
    {api.waitingOffers && <Offers key={user.id} api={api} userId={user.id} />}
    {schedule && <>
      <section aria-label="Buổi hôm nay">
        <h2>Buổi hôm nay</h2>
        <Visits items={todaysVisits(schedule.today, data.asOf)} today />
      </section>
      <section aria-label="Buổi sắp tới">
        <h2>Buổi sắp tới ({schedule.nextCount})</h2>
        <Visits items={schedule.next} />
      </section>
    </>}
  </div>;
}
