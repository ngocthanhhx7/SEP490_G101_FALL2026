import { profileAreaLabels } from '../../../utils/sitter-area-label.js';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Camera, Check, Clock3, HeartHandshake, Info, LifeBuoy, RefreshCw } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { BookingVisitReport } from '../../../components/common/BookingVisitReport.jsx';
import { VisitEvidencePreview } from '../../../components/common/VisitEvidencePreview.jsx';
import { VisitTravel } from '../../../components/common/VisitTravel.jsx';
import { createVisitTravelApi } from '../../../services/visit-travel-api.js';
import { createApiClient } from '../../../services/api-client.js';
import { workflowStatusLabels } from '../../../components/common/CareWorkflowReport.jsx';
import { Button, Notice } from '../../../components/ui/index.js';
import { useSession } from '../../../contexts/SessionContext.jsx';
import { useApiResource } from '../../../hooks/useApiResource.js';
import { useVisitTracker } from '../../../hooks/useVisitTracker.js';
import { createVisitTrackerApi } from '../../../services/visit-tracker-api.js';
import { createServiceBasketApi } from '../../../services/service-basket-api.js';
import { createPrivateImageApi } from '../../../services/private-image-api.js';
import { createComplaintApi } from '../../../services/complaint-api.js';
import { complaintSubmitPath } from '../../../utils/complaint-presentation.js';
import { apiErrorFeedback } from '../../../utils/api-error-feedback.js';
import { VISIT_LATE_NOTICE } from '../../../constants/visit-late-notice.js';
import './visit-status-tracker.css';

const vietnam = { timeZone: 'Asia/Ho_Chi_Minh' };
const time = new Intl.DateTimeFormat('vi-VN', { ...vietnam, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat('en-GB', { ...vietnam, day: '2-digit', month: '2-digit' });
const fullDay = new Intl.DateTimeFormat('en-GB', { ...vietnam, day: '2-digit', month: '2-digit', year: 'numeric' });
const weekday = new Intl.DateTimeFormat('vi-VN', { ...vietnam, weekday: 'long' });
const ratingFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

const labels = {
  ASSIGNED: 'Đã nhận',
  IN_PROGRESS: 'Đang làm',
  FINISHED: 'Đã xong',
  REPORT_READY: 'Có báo cáo',
  FINDING_SITTER: 'Đang tìm người',
  CANCELLED: 'Đã huỷ',
  CLOSED: 'Đã đóng',
  AWAITING_PAYMENT: 'Chờ thanh toán trước',
  PAYMENT_EXPIRED: 'Hết hạn thanh toán',
  CARE_PLAN_PENDING: 'Chờ kế hoạch chăm sóc',
  OVERDUE: 'Quá hạn',
  PENDING: 'Đang cập nhật'
};

function heroHeadline(status, petNames, sitter) {
  const subject = petNames || 'Thú cưng';
  switch (status) {
    case 'IN_PROGRESS':
      return `${subject} đang được chăm sóc`;
    case 'ASSIGNED':
      return `${sitter?.name ?? 'Người chăm sóc'} đã nhận buổi chăm sóc`;
    case 'FINDING_SITTER':
      return 'Đang tìm người chăm sóc phù hợp';
    case 'FINISHED':
      return 'Đã xong · Đang hoàn tất báo cáo';
    case 'REPORT_READY':
      return 'Đã xong · Báo cáo đã sẵn sàng';
    case 'CANCELLED':
      return 'Buổi chăm sóc đã huỷ';
    case 'CLOSED':
      return 'Buổi chăm sóc đã được điều phối đóng';
    case 'AWAITING_PAYMENT':
      return 'Buổi đang chờ thanh toán trước';
    case 'PAYMENT_EXPIRED':
      return 'Lịch đặt đã hết hạn thanh toán';
    case 'CARE_PLAN_PENDING':
      return 'Buổi đang chờ hoàn thiện kế hoạch chăm sóc';
    default:
      return `${subject} · ${labels[status] ?? labels.PENDING}`;
  }
}

function clockRange(start, end) {
  if (!start || !end) return 'Chưa ghi nhận';
  const differentDays = fullDay.format(new Date(start)) !== fullDay.format(new Date(end));
  return time.format(new Date(start)) + ' – ' + (differentDays ? day.format(new Date(end)) + ', ' : '') + time.format(new Date(end));
}

function eventTime(value, startAt) {
  if (!value) return '—';
  const date = new Date(value);
  const onVisitDay = startAt && fullDay.format(date) === fullDay.format(new Date(startAt));
  return (onVisitDay ? '' : day.format(date) + ', ') + time.format(date);
}

function updateLabel(key, sitter) {
  const name = sitter?.name ?? 'Người chăm sóc';
  return {
    ASSIGNED: name + ' nhận buổi chăm sóc.',
    ARRIVED: name + ' đã đến và check-in.',
    IN_PROGRESS: 'Người chăm sóc bắt đầu làm việc theo checklist.',
    FINISHED: 'Người chăm sóc đã check-out.',
    REPORT_READY: 'Người chăm sóc đã check-out. Báo cáo chăm sóc đã sẵn sàng.'
  }[key];
}

function Panel({ title, className = '', children }) {
  const id = useId();
  return (
    <section className={`visit-tracker-panel ${className}`.trim()} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

function Progress({ visit, steps }) {
  return (
    <Panel title="Tiến trình buổi">
      {visit.showProgress ? (
        <ol className="visit-tracker-steps">
          {steps.map((step, index) => {
            const current = step.key === visit.status;
            return (
              <li key={step.key} aria-current={current ? 'step' : undefined} data-reached={step.reached}>
                <span className="visit-tracker-step-mark" aria-hidden="true">
                  {step.reached && !current ? <Check size={20} /> : index + 1}
                </span>
                <strong>{labels[step.key]}</strong>
                <time dateTime={step.at ?? undefined}>
                  {current && step.key === 'IN_PROGRESS' && step.at ? 'từ ' : ''}
                  {eventTime(step.at, visit.startAt)}
                </time>
              </li>
            );
          })}
        </ol>
      ) : (
        <p>{labels[visit.status] ?? labels.PENDING}</p>
      )}
      {visit.showProgress && (
        <p className="visit-tracker-note">
          Trang tự cập nhật khi người chăm sóc check-in, lưu nhiệm vụ hoặc check-out. Báo cáo chăm sóc có ngay sau khi
          check-out.
        </p>
      )}
    </Panel>
  );
}

function ReportAction({ bookingId, visitId, onViewSitterProfile = null }) {
  const api = useMemo(() => createServiceBasketApi(), []);
  const images = useMemo(() => createPrivateImageApi(), []);
  const complaints = useMemo(() => createComplaintApi(), []);
  const load = useCallback(
    async ({ signal }) => {
      const [booking, eligibilityResult] = await Promise.all([
        api.booking(bookingId, { signal }),
        complaints.eligibility({ bookingId, signal }).catch(() => null)
      ]);
      const visit = booking.details?.visits?.find((row) => row.id === visitId) ?? null;
      const match =
        eligibilityResult?.data?.visits?.find((row) => row.id === visitId || row.customerVisitId === visitId) ?? null;
      const complaintAction =
        match && booking.state !== 'CANCELLED' && match.state !== 'CANCELLED'
          ? {
              to: complaintSubmitPath(bookingId, match.id),
              deadlineAt: match.eligibility?.deadlineAt ?? null,
              deadlineSource: match.eligibility?.deadlineSource ?? null,
              visitState: match.state,
              eligible: match.eligibility?.eligible === true,
              reason: match.eligibility?.reason ?? null
            }
          : null;
      return { data: visit ? { visit, complaintAction } : null };
    },
    [api, bookingId, complaints, visitId]
  );
  const report = useApiResource(load);
  if (report.status === 'loading') return <p role="status">Đang tải báo cáo chăm sóc…</p>;
  if (report.status !== 'success' || !report.data?.visit) {
    return (
      <p>
        Chưa mở được báo cáo.{' '}
        <Button variant="ghost" onClick={report.retry}>
          Thử lại
        </Button>
      </p>
    );
  }
  return (
    <BookingVisitReport
      visit={report.data.visit}
      buttonLabel="Xem báo cáo chăm sóc"
      readEvidence={images.read}
      complaintAction={report.data.complaintAction}
      onViewSitterProfile={onViewSitterProfile}
    />
  );
}

function CareUpdates({ tasks, startAt }) {
  const images = useMemo(() => createPrivateImageApi(), []);
  const [expanded, setExpanded] = useState({});

  const recordedTasks = tasks.filter((task) => task.at);
  const latestKey = recordedTasks.reduce(
    (best, task) => (!best || Date.parse(task.at) > Date.parse(best.at) ? task : best),
    null
  )?.taskKey;

  return (
    <Panel title="Nhiệm vụ và ảnh trong buổi">
      {recordedTasks.length ? (
        <div className="visit-tracker-task-list">
          {tasks.map((task) => {
            const hasDetails = Boolean(
              task.note || task.skipReason || task.fields?.length || task.photos?.length
            );
            const isOpen = expanded[task.taskKey] ?? task.taskKey === latestKey;
            const statusText = workflowStatusLabels[task.status] ?? task.status;
            return (
              <article className="visit-tracker-task-row" key={task.taskKey} data-status={task.status}>
                <div className="visit-tracker-task-row__head">
                  <div>
                    <h3>
                      {task.title}
                      {task.petName ? ` · ${task.petName}` : ''}
                    </h3>
                    <p className="visit-tracker-task-row__meta">
                      <span>{statusText}</span>
                      {task.at && (
                        <>
                          {' · '}
                          <time dateTime={task.at}>{eventTime(task.at, startAt)}</time>
                        </>
                      )}
                      {task.photos?.length > 0 && ` · ${task.photos.length} ảnh`}
                    </p>
                  </div>
                  {hasDetails && (
                    <Button
                      variant="ghost"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpanded((prev) => ({
                          ...prev,
                          [task.taskKey]: !isOpen
                        }))
                      }
                    >
                      {isOpen ? 'Thu gọn' : 'Chi tiết'}
                    </Button>
                  )}
                </div>

                {hasDetails && isOpen && (
                  <div className="visit-tracker-task-row__details">
                    {task.note && <p>{task.note}</p>}
                    {task.skipReason && <p>Lý do bỏ qua: {task.skipReason}</p>}
                    {task.fields?.length > 0 && (
                      <dl className="visit-tracker-task-row__fields">
                        {task.fields.map((field) => (
                          <div key={field.label}>
                            <dt>{field.label}</dt>
                            <dd>{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {!!task.photos?.length && (
                      <div className="visit-evidence-gallery">
                        {task.photos.map((photo) => (
                          <VisitEvidencePreview
                            key={photo.mediaId}
                            mediaId={photo.mediaId}
                            read={images.read}
                            label={photo.label}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <p>Chưa có nhiệm vụ hoặc ảnh được chia sẻ trong buổi này.</p>
      )}
    </Panel>
  );
}

function PublishedProfile({ load }) {
  const readProfile = useCallback(async ({ signal }) => {
    const fresh = await load(signal);
    const profile = fresh.actions?.profile ? fresh.sitter?.profile ?? null : null;
    return {
      data: profile
        ? { ...profile, completedVisitsCount: fresh.sitter?.completedVisitsCount }
        : null
    };
  }, [load]);
  const result = useApiResource(readProfile);
  if (result.status === 'loading') return <p role="status">Đang tải hồ sơ…</p>;
  if (result.status === 'error')
    return (
      <p role="alert">
        Chưa tải được hồ sơ. <Button onClick={result.retry}>Thử lại</Button>
      </p>
    );
  if (!result.data?.bio) return <p role="status">Hồ sơ hiện không được công bố.</p>;
  return (
    <>
      <p>{result.data.bio}</p>
      {result.data.areas?.length > 0 && (
        <p>
          <strong>Khu vực giới thiệu:</strong> {profileAreaLabels(result.data.areas).join(', ')}
        </p>
      )}
      {result.data.experience && <p><strong>Kinh nghiệm:</strong> {result.data.experience}</p>}
      {Number.isSafeInteger(result.data.completedVisitsCount) && (
        <p><strong>Số buổi đã làm:</strong> {result.data.completedVisitsCount} buổi</p>
      )}
      <section className="visit-tracker-recent-ratings" aria-label="Đánh giá gần đây">
        <h3>Đánh giá gần đây</h3>
        {result.data.recentRatings?.length ? <ul>{result.data.recentRatings.map((row, index) =>
          <li key={row.createdAt + ':' + index}>
            <div><strong aria-label={row.rating + ' sao'}>{'★'.repeat(row.rating)}{'☆'.repeat(5 - row.rating)}</strong>
              <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</time></div>
            {row.comment && <p>{row.comment}</p>}
          </li>)}</ul> : <p>Chưa có nhận xét gần đây để hiển thị.</p>}
      </section>
    </>
  );
}

function Tracker({ bookingId, visitId }) {
  const location = useLocation();
  const [profileOpen, setProfileOpen] = useState(location.state?.openSitterProfile === true);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [activeTab, setActiveTab] = useState('progress');
  const tabRefs = useRef([]);
  const read = useMemo(() => createVisitTrackerApi(), []);
  const images = useMemo(() => createPrivateImageApi(), []);
  const { getCsrfToken } = useSession();
  const request = useMemo(() => createApiClient({ getCsrfToken }), [getCsrfToken]);
  const travelApi = useMemo(() => createVisitTravelApi(request), [request]);
  const dogWalkApi = useMemo(() => createVisitTravelApi(request, { dogWalk: true }), [request]);
  const load = useCallback((signal) => read(bookingId, visitId, { signal }), [read, bookingId, visitId]);
  const { data, error, lastSuccessAt, isTerminal, retry } = useVisitTracker(load);
  const back = '/account/bookings/' + encodeURIComponent(bookingId);

  useEffect(() => {
    if (location.state?.openSitterProfile === true) setProfileOpen(true);
  }, [location.state?.openSitterProfile]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [bookingId, visitId, data?.sitter?.hasAvatar, data?.sitter?.avatarVersion]);

  if (!data) {
    return (
      <div className="visit-tracker">
        <Link className="pwc-button pwc-button--ghost visit-tracker-back" data-page-back to={back}>
          <ArrowLeft size={18} aria-hidden="true" />
          Quay lại Lịch đặt
        </Link>
        {error ? (
          <Notice
            state="error"
            title={apiErrorFeedback(error)}
            action={
              error.status !== 404 && (
                <Button variant="secondary" onClick={retry}>
                  Thử lại
                </Button>
              )
            }
          />
        ) : (
          <Notice state="loading" title="Đang tải buổi chăm sóc…" />
        )}
      </div>
    );
  }

  const { visit, booking, sitter, progress, updates, actions, careUpdates, careSummary, evidence = [], customerNote } = data;
  const status = labels[visit.status] ?? labels.PENDING;
  const range = clockRange(visit.startAt, visit.endAt);
  const petNames = visit.pets.map((pet) => pet.name).join(', ');
  const petDetails = visit.pets.map((pet) => (pet.breed ? pet.name + ' (' + pet.breed + ')' : pet.name)).join(', ');
  const start = visit.startAt && new Date(visit.startAt);
  const date = start ? weekday.format(start) + ', ' + fullDay.format(start) : null;
  const serviceName = visit.serviceDisplayName || visit.serviceName;
  const caption = [serviceName, date, range, petNames].filter(Boolean).join(' · ');

  const normalizedTasks = careSummary?.tasks
    ? careSummary.tasks
    : Array.isArray(careUpdates)
      ? careUpdates.map((item) => ({
          ...item,
          note: null,
          skipReason: null,
          fields: []
        }))
      : null;

  const recordedTasks = (normalizedTasks ?? []).filter((t) => t.at);
  const latestRecordedTask = recordedTasks.reduce(
    (best, item) => (!best || Date.parse(item.at) > Date.parse(best.at) ? item : best),
    null
  );
  const latestMilestone = updates[0] ?? null;
  const latestActivity =
    latestRecordedTask && (!latestMilestone || Date.parse(latestRecordedTask.at) >= Date.parse(latestMilestone.at))
      ? {
          label: `${latestRecordedTask.title}${latestRecordedTask.petName ? ` (${latestRecordedTask.petName})` : ''} — ${workflowStatusLabels[latestRecordedTask.status] ?? latestRecordedTask.status}`,
          at: latestRecordedTask.at
        }
      : latestMilestone
        ? { label: updateLabel(latestMilestone.key, sitter), at: latestMilestone.at }
        : null;

  const taskPhotoGroups = (normalizedTasks ?? [])
    .filter((t) => t.photos?.length > 0)
    .map((t) => ({
      key: t.taskKey,
      heading: `${t.title} · ${t.petName || 'Cả buổi'}`,
      photos: t.photos
    }));
  const totalPhotos = evidence.length + taskPhotoGroups.reduce((sum, group) => sum + group.photos.length, 0);

  const tabs = [
    { id: 'progress', label: 'Tiến độ', icon: Clock3 },
    { id: 'photos', label: totalPhotos > 0 ? `Ảnh (${totalPhotos})` : 'Ảnh', icon: Camera },
    { id: 'info', label: 'Thông tin', icon: Info }
  ];

  function handleTabKeyDown(event, index) {
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setActiveTab(tabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  }

  const visitFactsDl = (
    <dl className="visit-tracker-facts">
      <div>
        <dt>Dịch vụ</dt>
        <dd>{[serviceName, visit.durationMinutes && visit.durationMinutes + ' phút'].filter(Boolean).join(', ') || '—'}</dd>
      </div>
      <div>
        <dt>Thú cưng</dt>
        <dd>{petDetails || '—'}</dd>
      </div>
      <div>
        <dt>Địa chỉ</dt>
        <dd>{visit.address || '—'}</dd>
      </div>
      <div>
        <dt>Giờ chăm sóc</dt>
        <dd>{range}</dd>
      </div>
      <div>
        <dt>Lịch đặt</dt>
        <dd>
          {booking.code ?? booking.id} · buổi {booking.visitNumber} trên {booking.visitCount}
        </dd>
      </div>
    </dl>
  );

  return (
    <div className="visit-tracker">
      <Link className="pwc-button pwc-button--ghost visit-tracker-back" data-page-back to={back}>
        <ArrowLeft size={18} aria-hidden="true" />
        Quay lại Lịch đặt{booking.code && ' ' + booking.code}
      </Link>

      <header className="visit-tracker-heading">
        <div>
          <h1>Theo dõi buổi chăm sóc</h1>
          <span className="visit-tracker-status" data-status={visit.status}>
            {status}
          </span>
        </div>
        <p>{caption}</p>
        {visit.late === true && (
          <p className="visit-tracker-late" role="status">
            {VISIT_LATE_NOTICE}
          </p>
        )}
      </header>

      {error && (
        <div className="visit-tracker-stale" role="status">
          <span>Chưa cập nhật được trạng thái. Trang sẽ tự thử lại.</span>
          <Button variant="secondary" onClick={retry}>
            <RefreshCw size={15} aria-hidden="true" />
            Thử lại
          </Button>
        </div>
      )}

      <div className="visit-tracker-grid">
        <div className="visit-tracker-stack">
          <section className="visit-tracker-hero" data-status={visit.status} aria-label="Tổng quan trạng thái buổi">
            <div className="visit-tracker-hero__top">
              <span className="visit-tracker-hero__badge">
                <HeartHandshake size={15} aria-hidden="true" />
                {status}
              </span>
              <span className="visit-tracker-hero__refresh">
                {`${isTerminal ? 'Trạng thái cuối' : 'Tự cập nhật'} · Đã cập nhật trang lúc ${eventTime(lastSuccessAt ?? data.asOf, visit.startAt)}`}
              </span>
            </div>
            <h2 className="visit-tracker-hero__title">{heroHeadline(visit.status, petNames, sitter)}</h2>
            {careSummary && careSummary.totalVisibleTasks > 0 && (
              <p className="visit-tracker-hero__progress">
                {`${careSummary.handledCount}/${careSummary.totalVisibleTasks} việc đã xử lý (${careSummary.completedCount} đã thực hiện${careSummary.skippedCount > 0 ? ` · ${careSummary.skippedCount} bỏ qua có lý do` : ''})`}
              </p>
            )}
            {latestActivity && (
              <p className="visit-tracker-hero__activity">
                {`Cập nhật gần nhất: ${latestActivity.label} lúc ${eventTime(latestActivity.at, visit.startAt)}`}
              </p>
            )}
            {actions.careReport && (
              <div className="visit-tracker-hero__cta">
                <ReportAction
                  bookingId={booking.id}
                  visitId={visit.id}
                  onViewSitterProfile={actions.profile ? () => setProfileOpen(true) : null}
                />
              </div>
            )}
          </section>

          {actions.walkLocation?.available === true && (
            <Panel title="Theo dõi đi dạo">
              <VisitTravel api={dogWalkApi} visitId={visit.id} available dogWalk />
            </Panel>
          )}

          <div className="visit-tracker-tabs" role="tablist" aria-label="Thông tin theo dõi buổi">
            {tabs.map((tab, idx) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`visit-tracker-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`visit-tracker-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  className="visit-tracker-tab"
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, idx)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === 'progress' && (
            <div
              id="visit-tracker-panel-progress"
              className="visit-tracker-stack"
              role="tabpanel"
              aria-labelledby="visit-tracker-tab-progress"
            >
              <Progress visit={visit} steps={progress} />
              {normalizedTasks !== null && <CareUpdates tasks={normalizedTasks} startAt={visit.startAt} />}
              {updates.length > 0 && (
                <Panel title="Cập nhật trong buổi">
                  <ul className="visit-tracker-updates">
                    {updates.map(({ key, at }) => (
                      <li key={key}>
                        <time dateTime={at}>{eventTime(at, visit.startAt)}</time>
                        <span>{updateLabel(key, sitter)}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          )}

          {activeTab === 'photos' && (
            <div
              id="visit-tracker-panel-photos"
              className="visit-tracker-stack"
              role="tabpanel"
              aria-labelledby="visit-tracker-tab-photos"
            >
              <Panel title="Ảnh đã chia sẻ">
                {totalPhotos === 0 ? (
                  <p>Chưa có ảnh nào được chia sẻ trong buổi này.</p>
                ) : (
                  <div className="visit-tracker-photo-groups">
                    {evidence.length > 0 && (
                      <div className="visit-tracker-photo-group">
                        <h3>Ảnh check-in và check-out</h3>
                        <div className="visit-evidence-gallery">
                          {evidence.map((item) => (
                            <VisitEvidencePreview
                              key={item.kind + item.mediaId}
                              mediaId={item.mediaId}
                              read={images.read}
                              label={item.kind === 'CHECK_IN' ? 'Ảnh check-in' : 'Ảnh check-out'}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {taskPhotoGroups.map((group) => (
                      <div className="visit-tracker-photo-group" key={group.key}>
                        <h3>{group.heading}</h3>
                        <div className="visit-evidence-gallery">
                          {group.photos.map((photo) => (
                            <VisitEvidencePreview
                              key={photo.mediaId}
                              mediaId={photo.mediaId}
                              read={images.read}
                              label={photo.label}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          )}

          {activeTab === 'info' && (
            <div
              id="visit-tracker-panel-info"
              className="visit-tracker-stack"
              role="tabpanel"
              aria-labelledby="visit-tracker-tab-info"
            >
              <Panel title="Thông tin buổi">
                {visitFactsDl}
                {customerNote && (
                  <div className="visit-tracker-customer-note">
                    <h3>Ghi chú từ người chăm sóc</h3>
                    <p>{customerNote}</p>
                  </div>
                )}
              </Panel>
            </div>
          )}
        </div>

        <aside className="visit-tracker-stack" aria-label="Người chăm sóc và thao tác">
          {(sitter || actions.incident === true) && (
            <Panel title="Người chăm sóc">
              {sitter && (
                <div className="visit-tracker-person">
                  {sitter.hasAvatar && !avatarFailed ? (
                    <span className="visit-tracker-person__avatar-frame">
                      <img
                        className="visit-tracker-person__avatar"
                        src={`/api/v1/bookings/${encodeURIComponent(booking.id)}/visits/${encodeURIComponent(visit.id)}/sitter-avatar${Number.isSafeInteger(sitter.avatarVersion) ? `?v=${sitter.avatarVersion}` : ''}`}
                        alt={`Ảnh đại diện ${sitter.name}`}
                        onError={() => setAvatarFailed(true)}
                      />
                    </span>
                  ) : (
                    <span role="img" aria-label={`Ảnh đại diện ${sitter.name}`}>
                      {sitter.name
                        .trim()
                        .split(/\s+/u)
                        .filter((_, index, words) => index === 0 || index === words.length - 1)
                        .map((word) => word[0])
                        .join('')
                        .toUpperCase()}
                    </span>
                  )}
                  <div>
                    <strong>{sitter.name}</strong>
                    <p>
                      {Number.isFinite(sitter.rating) ? '★ ' + ratingFormat.format(sitter.rating) + ' trên 5' : 'Chưa có đánh giá'}
                      {sitter.reviewCount > 0 && ' · ' + sitter.reviewCount + ' đánh giá'}
                      {Number.isSafeInteger(sitter.completedVisitsCount) && ` · ${sitter.completedVisitsCount} buổi đã làm`}
                    </p>
                  </div>
                </div>
              )}
              <div className="visit-tracker-actions visit-tracker-sitter-actions">
                {actions.profile && (
                  <Button variant="secondary" aria-expanded={profileOpen} onClick={() => setProfileOpen((value) => !value)}>
                    {profileOpen ? 'Thu gọn hồ sơ người chăm sóc' : 'Xem hồ sơ người chăm sóc'}
                  </Button>
                )}
                {actions.incident === true && (
                  <Link
                    className="pwc-button pwc-button--secondary"
                    to={'/visits/' + encodeURIComponent(visit.id) + '/incidents/new'}
                  >
                    Báo sự cố
                  </Link>
                )}
                <Link
                  className="pwc-button pwc-button--ghost"
                  to="/contact"
                  state={{ helpFrom: location.pathname }}
                >
                  <LifeBuoy size={16} aria-hidden="true" />
                  Hỗ trợ buổi chăm sóc
                </Link>
              </div>
              {actions.profile && profileOpen && <PublishedProfile load={load} />}
            </Panel>
          )}

          {actions.travel === true && <VisitTravel api={travelApi} visitId={visit.id} available />}
          <Panel title="Thông tin buổi" className="visit-tracker-desktop-facts">
            {visitFactsDl}
            {customerNote && (
              <div className="visit-tracker-customer-note">
                <h3>Ghi chú từ người chăm sóc</h3>
                <p>{customerNote}</p>
              </div>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

export function VisitStatusTrackerPage() {
  const { bookingId, visitId } = useParams();
  return <Tracker key={bookingId + ':' + visitId} bookingId={bookingId} visitId={visitId} />;
}
