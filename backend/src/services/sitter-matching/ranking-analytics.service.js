import { Types } from 'mongoose';
import { matchingModels } from '../../models/sitter-matching.model.js';
import { userModel } from '../../models/user.model.js';
import { number, weights as validateWeights } from '../../validators/pet-care.validator.js';
import { DEFAULT_WEIGHTS, scoreSitter } from './scoring.service.js';

const DAY_MS = 86_400_000;
const OUTCOME_SAMPLE_LIMIT = 1000;
const PROFILE_SAMPLE_LIMIT = 200;

function pct(numerator, denominator) {
  if (!Number.isFinite(denominator) || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function kpiStatus(denominator, minSample = 5) {
  if (!Number.isFinite(denominator) || denominator <= 0) return 'NO_DATA';
  return denominator < minSample ? 'INSUFFICIENT_DATA' : 'OK';
}

export async function computeRankingAnalytics({ connection, clock = Date.now, days = 30 }) {
  const { SitterVisitOutcome, SitterMatchingProfile } = matchingModels(connection);
  const nowMs = clock();
  const since = days ? new Date(nowMs - days * DAY_MS) : null;
  const outcomeFilter = since ? { occurredAt: { $gte: since, $lte: new Date(nowMs) } } : {};

  const [outcomeRows, profileRows, offerAgg, serviceDocs] = await Promise.all([
    SitterVisitOutcome.find(outcomeFilter).select('+provenance').sort({ occurredAt: -1, _id: -1 }).limit(OUTCOME_SAMPLE_LIMIT + 1).lean(),
    SitterMatchingProfile.find({ active: true }).select('userId serviceIds').sort({ _id: 1 }).limit(PROFILE_SAMPLE_LIMIT + 1).lean(),
    typeof connection.db?.collection === 'function'
      ? connection.db.collection('employeevisitoffers').aggregate([
        ...(since ? [{ $match: { createdAt: { $gte: since, $lte: new Date(nowMs) } } }] : []),
        { $group: { _id: '$state', count: { $sum: 1 } } }
      ], { maxTimeMS: 3000 }).toArray().catch(() => [])
      : Promise.resolve([]),
    typeof connection.db?.collection === 'function'
      ? connection.db.collection('services').find({}, { projection: { _id: 1, name: 1, code: 1 } }).limit(100).toArray().catch(() => [])
      : Promise.resolve([])
  ]);

  const outcomeTruncated = outcomeRows.length > OUTCOME_SAMPLE_LIMIT;
  const profileTruncated = profileRows.length > PROFILE_SAMPLE_LIMIT;
  const outcomes = outcomeRows.slice(0, OUTCOME_SAMPLE_LIMIT);
  const profiles = profileRows.slice(0, PROFILE_SAMPLE_LIMIT);

  const serviceNameMap = new Map(serviceDocs.map((s) => [String(s._id), s.name ?? s.code ?? String(s._id)]));

  let completed = 0;
  let faults = 0;
  let excused = 0;
  let onTime = 0;
  let late = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  let missingRatingOnCompleted = 0;
  let missingOnTimeOnCompleted = 0;
  let trainingEligibleFalseCount = 0;
  let fixtureSourceCount = 0;

  const sitterAgg = new Map();
  const serviceAgg = new Map();

  for (const row of outcomes) {
    const sid = String(row.sitterId);
    const svcId = String(row.serviceId);
    const sStats = sitterAgg.get(sid) ?? { completed: 0, faults: 0, ratingCount: 0 };
    const svcStats = serviceAgg.get(svcId) ?? {
      serviceId: svcId,
      serviceName: serviceNameMap.get(svcId) ?? svcId,
      completed: 0,
      faults: 0,
      excused: 0,
      onTime: 0,
      late: 0,
      ratingSum: 0,
      ratingCount: 0
    };

    if (row.provenance?.trainingEligible === false) trainingEligibleFalseCount += 1;
    if (typeof row.sourceRef === 'string' && /fixture|demo|synthetic/i.test(row.sourceRef)) fixtureSourceCount += 1;

    if (row.resolution === 'COMPLETED') {
      completed += 1;
      sStats.completed += 1;
      svcStats.completed += 1;
      if (Number.isSafeInteger(row.rating)) {
        ratingSum += row.rating;
        ratingCount += 1;
        sStats.ratingCount += 1;
        svcStats.ratingSum += row.rating;
        svcStats.ratingCount += 1;
      } else {
        missingRatingOnCompleted += 1;
      }
      if (typeof row.onTime === 'boolean') {
        if (row.onTime) {
          onTime += 1;
          svcStats.onTime += 1;
        } else {
          late += 1;
          svcStats.late += 1;
        }
      } else {
        missingOnTimeOnCompleted += 1;
      }
    } else if (row.resolution === 'SITTER_FAULT') {
      faults += 1;
      sStats.faults += 1;
      svcStats.faults += 1;
    } else if (row.resolution === 'EXCUSED') {
      excused += 1;
      svcStats.excused += 1;
    }

    sitterAgg.set(sid, sStats);
    serviceAgg.set(svcId, svcStats);
  }

  const nonExcused = completed + faults;
  const punctualityDenom = onTime + late;

  const offerCounts = new Map(offerAgg.map((row) => [row._id, row.count]));
  const acceptedOffers = offerCounts.get('ACCEPTED') ?? 0;
  const declinedOffers = offerCounts.get('DECLINED') ?? 0;
  const expiredOffers = offerCounts.get('EXPIRED') ?? 0;
  const revokedOffers = offerCounts.get('REVOKED') ?? 0;
  const resolvedOffers = acceptedOffers + declinedOffers + expiredOffers + revokedOffers;

  let establishedSittersCount = 0;
  let limitedHistorySittersCount = 0;
  let zeroOutcomeSittersCount = 0;
  for (const p of profiles) {
    const st = sitterAgg.get(String(p.userId));
    if (!st || (st.completed === 0 && st.faults === 0)) zeroOutcomeSittersCount += 1;
    else if (st.completed >= 20 && st.ratingCount >= 10) establishedSittersCount += 1;
    else limitedHistorySittersCount += 1;
  }

  const completionRateVal = pct(completed, nonExcused);
  const onTimeRateVal = pct(onTime, punctualityDenom);
  const faultRateVal = pct(faults, nonExcused);
  const avgRatingVal = ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 100) / 100 : null;
  const offerAcceptanceVal = pct(acceptedOffers, resolvedOffers);

  const kpis = [
    {
      id: 'completionRate',
      label: 'Tỷ lệ hoàn thành',
      value: completionRateVal,
      unit: '%',
      numerator: completed,
      denominator: nonExcused,
      coverage: pct(nonExcused, outcomes.length),
      sampleSize: nonExcused,
      formula: 'COMPLETED / (COMPLETED + SITTER_FAULT)',
      source: 'aivisitoutcomes',
      exclusions: `Loại trừ ${excused} ca EXCUSED khỏi mẫu lỗi`,
      status: kpiStatus(nonExcused)
    },
    {
      id: 'onTimeRate',
      label: 'Tỷ lệ đúng giờ',
      value: onTimeRateVal,
      unit: '%',
      numerator: onTime,
      denominator: punctualityDenom,
      coverage: pct(punctualityDenom, completed),
      sampleSize: punctualityDenom,
      formula: 'onTime=true / (onTime + late) trên ca COMPLETED có dữ liệu giờ',
      source: 'aivisitoutcomes.onTime',
      exclusions: `${missingOnTimeOnCompleted} ca COMPLETED thiếu bằng chứng onTime`,
      status: kpiStatus(punctualityDenom)
    },
    {
      id: 'sitterFaultRate',
      label: 'Tỷ lệ lỗi sitter',
      value: faultRateVal,
      unit: '%',
      numerator: faults,
      denominator: nonExcused,
      coverage: pct(nonExcused, outcomes.length),
      sampleSize: nonExcused,
      formula: 'SITTER_FAULT / (COMPLETED + SITTER_FAULT)',
      source: 'aivisitoutcomes.resolution',
      exclusions: 'Không tính EXCUSED hoặc khiếu nại chưa xác minh',
      status: kpiStatus(nonExcused)
    },
    {
      id: 'averagePublicRating',
      label: 'Điểm đánh giá trung bình',
      value: avgRatingVal,
      unit: '/5',
      numerator: Math.round(ratingSum * 10) / 10,
      denominator: ratingCount,
      coverage: pct(ratingCount, completed),
      sampleSize: ratingCount,
      formula: 'Tổng rating / số ca COMPLETED có rating (không gồm prior)',
      source: 'aivisitoutcomes.rating',
      exclusions: `${missingRatingOnCompleted} ca COMPLETED chưa có rating`,
      status: kpiStatus(ratingCount)
    },
    {
      id: 'offerAcceptanceRate',
      label: 'Tỷ lệ nhận lời mời',
      value: offerAcceptanceVal,
      unit: '%',
      numerator: acceptedOffers,
      denominator: resolvedOffers,
      coverage: resolvedOffers > 0 ? 100 : null,
      sampleSize: resolvedOffers,
      formula: 'ACCEPTED / (ACCEPTED + DECLINED + EXPIRED + REVOKED)',
      source: 'employeevisitoffers',
      exclusions: `Loại trừ ${offerCounts.get('PENDING') ?? 0} lời mời đang PENDING`,
      status: kpiStatus(resolvedOffers)
    }
  ];

  const byService = [...serviceAgg.values()]
    .map((svc) => ({
      serviceId: svc.serviceId,
      serviceName: svc.serviceName,
      completed: svc.completed,
      faults: svc.faults,
      excused: svc.excused,
      onTimeRate: pct(svc.onTime, svc.onTime + svc.late),
      averageRating: svc.ratingCount > 0 ? Math.round((svc.ratingSum / svc.ratingCount) * 100) / 100 : null,
      ratingCount: svc.ratingCount,
      sampleCount: svc.completed + svc.faults + svc.excused
    }))
    .sort((a, b) => b.sampleCount - a.sampleCount);

  const diagnostics = [];
  if (punctualityDenom >= 5 && onTimeRateVal !== null && onTimeRateVal < 90) {
    diagnostics.push({
      id: 'LOW_ON_TIME_RATE',
      severity: 'warning',
      title: `Tỷ lệ đúng giờ đang ở mức ${onTimeRateVal}% (${onTime}/${punctualityDenom} ca)`,
      evidence: `Có ${late} ca đi muộn trên ${punctualityDenom} ca có bằng chứng thời gian.`,
      recommendation: 'Kiểm tra độ trễ định tuyến OSRM/buffer giữa hai ca liên tiếp trước khi tăng trọng số Di chuyển (T) hoặc Tin cậy (R).'
    });
  }
  if (completed >= 5 && missingRatingOnCompleted > completed * 0.5) {
    diagnostics.push({
      id: 'LOW_RATING_COVERAGE',
      severity: 'info',
      title: `Độ phủ đánh giá đạt ${pct(ratingCount, completed)}% (${ratingCount}/${completed} ca hoàn thành)`,
      evidence: `${missingRatingOnCompleted} ca hoàn thành chưa có rating từ khách hàng.`,
      recommendation: 'Sitter ít đánh giá sẽ phụ thuộc nhiều vào prior 4.5★/10 lượt trong thành phần Q; không suy diễn điểm Q phản ánh toàn bộ chất lượng.'
    });
  }
  if (profiles.length > 0 && limitedHistorySittersCount + zeroOutcomeSittersCount > establishedSittersCount) {
    diagnostics.push({
      id: 'HIGH_LIMITED_HISTORY_SHARE',
      severity: 'info',
      title: `${limitedHistorySittersCount + zeroOutcomeSittersCount}/${profiles.length} sitter đang ở nhóm ít/chưa có lịch sử`,
      evidence: `Đủ lịch sử (≥20 ca & ≥10 đánh giá): ${establishedSittersCount}; Hạn chế: ${limitedHistorySittersCount}; Chưa có outcome: ${zeroOutcomeSittersCount}.`,
      recommendation: 'Ưu tiên giữ cơ hội tiếp cận cho sitter mới theo hard gates và xem xét độ nhạy khi tăng trọng số F hoặc Q.'
    });
  }
  if (nonExcused >= 5 && faultRateVal !== null && faultRateVal > 5) {
    diagnostics.push({
      id: 'HIGH_FAULT_RATE',
      severity: 'warning',
      title: `Tỷ lệ lỗi xác minh ở mức ${faultRateVal}% (${faults}/${nonExcused} ca)`,
      evidence: 'Lỗi sitter đã đối soát ảnh hưởng trực tiếp đến chỉ số hoàn thành C trong thành phần R.',
      recommendation: 'Kiểm tra nguyên nhân sự cố theo loại dịch vụ và năng lực huấn luyện trước khi điều chỉnh trọng số R.'
    });
  }

  return {
    windowDays: days,
    asOf: new Date(nowMs).toISOString(),
    kpis,
    sample: {
      outcomes: { count: outcomes.length, limit: OUTCOME_SAMPLE_LIMIT, truncated: outcomeTruncated },
      profiles: { count: profiles.length, limit: PROFILE_SAMPLE_LIMIT, truncated: profileTruncated }
    },
    sitterCoverage: {
      activeProfiles: profiles.length,
      established: establishedSittersCount,
      limitedHistory: limitedHistorySittersCount,
      zeroOutcomes: zeroOutcomeSittersCount
    },
    byService,
    dataQuality: {
      totalOutcomes: outcomes.length,
      completed,
      faults,
      excused,
      ratingCount,
      missingRatingOnCompleted,
      ratingCoveragePct: pct(ratingCount, completed),
      punctualityCount: punctualityDenom,
      missingOnTimeOnCompleted,
      punctualityCoveragePct: pct(punctualityDenom, completed),
      trainingEligibleFalseCount,
      fixtureSourceCount
    },
    diagnostics
  };
}

export async function simulateRankingPolicy({
  connection,
  repository,
  clock = Date.now,
  body = {}
}) {
  const weights = body.weights;
  validateWeights(weights);

  const extraTravelMinutes = body.extraTravelMinutes ?? 15;
  const busyMinutes = body.busyMinutes ?? 120;
  number(extraTravelMinutes, 0, 10000);
  number(busyMinutes, 0, 480);

  const historyCounts = Array.isArray(body.historyCounts) && body.historyCounts.length
    ? body.historyCounts
    : [0];
  historyCounts.forEach((n) => number(n, 0, Number.MAX_SAFE_INTEGER, true));

  let baselinePolicy;
  let baselineSource = 'APPROVED_POLICY';
  try {
    const active = await repository.ranking();
    baselinePolicy = { version: active.policy.version, weights: active.policy.weights };
  } catch {
    baselinePolicy = { version: null, weights: DEFAULT_WEIGHTS };
    baselineSource = 'DEFAULT_WEIGHTS';
  }

  const nowMs = clock();

  if (body.customCandidate && typeof body.customCandidate === 'object') {
    const c = body.customCandidate;
    const stats = {
      similarVisits: c.similarVisits ?? 0,
      ratingSum: c.ratingSum ?? 0,
      ratingCount: c.ratingCount ?? 0,
      completed: c.completed ?? 0,
      faults: c.faults ?? 0,
      onTime: c.onTime ?? 0,
      late: c.late ?? 0
    };
    const cTravel = c.extraTravelMinutes ?? extraTravelMinutes;
    const cBusy = c.busyMinutes ?? busyMinutes;
    const cHist = Array.isArray(c.historyCounts) && c.historyCounts.length ? c.historyCounts : historyCounts;

    const before = scoreSitter({ stats, historyCounts: cHist, extraTravelMinutes: cTravel, busyMinutes: cBusy, weights: baselinePolicy.weights });
    const after = scoreSitter({ stats, historyCounts: cHist, extraTravelMinutes: cTravel, busyMinutes: cBusy, weights });

    return {
      mode: 'SINGLE_SCENARIO',
      readOnly: true,
      asOf: new Date(nowMs).toISOString(),
      baselineSource,
      baselinePolicy,
      candidateWeights: weights,
      scenario: { extraTravelMinutes: cTravel, busyMinutes: cBusy, historyCounts: cHist },
      candidates: [{
        sitterId: 'custom-scenario',
        displayName: c.displayName || 'Ứng viên giả định (Single Scenario)',
        confidence: before.confidence,
        publicRating: before.rating,
        ratingCount: before.ratingCount,
        stats,
        rankBefore: 1,
        rankAfter: 1,
        rankDelta: 0,
        scoreBefore: before.score,
        scoreAfter: after.score,
        scoreDelta: Math.round((after.score - before.score) * 10) / 10,
        breakdownBefore: before.breakdown,
        breakdownAfter: after.breakdown
      }],
      summary: {
        cohortSize: 1,
        top1Changed: false,
        maxRankDelta: 0,
        avgAbsScoreDelta: Math.abs(Math.round((after.score - before.score) * 10) / 10)
      },
      disclaimer: 'Mô phỏng chỉ kiểm tra độ nhạy của công thức với bộ trọng số đề xuất trên dữ liệu đầu vào; không ghi thay đổi vào hệ thống và không chứng minh hiệu quả nhân quả thực tế.'
    };
  }

  const { SitterMatchingProfile, SitterVisitOutcome } = matchingModels(connection);
  const User = userModel(connection);
  const [profiles, inactiveCount] = await Promise.all([
    SitterMatchingProfile.find({ active: true }).select('userId').sort({ userId: 1 }).limit(50).lean(),
    SitterMatchingProfile.countDocuments({ active: false })
  ]);

  const sitterIds = profiles.map((p) => p.userId);
  const now = new Date(nowMs);
  const d180 = new Date(nowMs - 180 * DAY_MS);
  const d90 = new Date(nowMs - 90 * DAY_MS);

  const [users, aggRows] = await Promise.all([
    sitterIds.length
      ? User.find({ _id: { $in: sitterIds }, state: 'ACTIVE', roles: 'PET_SITTER', synthetic: { $ne: true } })
        .select('displayName').lean()
      : [],
    sitterIds.length
      ? SitterVisitOutcome.aggregate([
        { $match: { sitterId: { $in: sitterIds.map((id) => new Types.ObjectId(id)) }, occurredAt: { $gte: d180, $lte: now }, resolution: { $ne: 'EXCUSED' } } },
        {
          $group: {
            _id: '$sitterId',
            similarVisits: { $sum: { $cond: [{ $eq: ['$resolution', 'COMPLETED'] }, 1, 0] } },
            ratingSum: { $sum: { $cond: [{ $and: [{ $eq: ['$resolution', 'COMPLETED'] }, { $isNumber: '$rating' }] }, '$rating', 0] } },
            ratingCount: { $sum: { $cond: [{ $and: [{ $eq: ['$resolution', 'COMPLETED'] }, { $isNumber: '$rating' }] }, 1, 0] } },
            completed: { $sum: { $cond: [{ $and: [{ $eq: ['$resolution', 'COMPLETED'] }, { $gte: ['$occurredAt', d90] }] }, 1, 0] } },
            faults: { $sum: { $cond: [{ $and: [{ $eq: ['$resolution', 'SITTER_FAULT'] }, { $gte: ['$occurredAt', d90] }] }, 1, 0] } },
            onTime: { $sum: { $cond: [{ $and: [{ $eq: ['$resolution', 'COMPLETED'] }, { $gte: ['$occurredAt', d90] }, { $eq: ['$onTime', true] }] }, 1, 0] } },
            late: { $sum: { $cond: [{ $and: [{ $eq: ['$resolution', 'COMPLETED'] }, { $gte: ['$occurredAt', d90] }, { $eq: ['$onTime', false] }] }, 1, 0] } }
          }
        }
      ], { maxTimeMS: 5000 })
      : []
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u.displayName ?? 'Pet Sitter']));
  const statsMap = new Map(aggRows.map((r) => [String(r._id), r]));

  const evaluated = [];
  for (const profile of profiles) {
    const sid = String(profile.userId);
    if (!userMap.has(sid)) continue;
    const raw = statsMap.get(sid);
    const stats = {
      similarVisits: raw?.similarVisits ?? 0,
      ratingSum: raw?.ratingSum ?? 0,
      ratingCount: raw?.ratingCount ?? 0,
      completed: raw?.completed ?? 0,
      faults: raw?.faults ?? 0,
      onTime: raw?.onTime ?? 0,
      late: raw?.late ?? 0
    };
    const before = scoreSitter({ stats, historyCounts, extraTravelMinutes, busyMinutes, weights: baselinePolicy.weights });
    const after = scoreSitter({ stats, historyCounts, extraTravelMinutes, busyMinutes, weights });
    evaluated.push({
      sitterId: sid,
      displayName: userMap.get(sid),
      confidence: before.confidence,
      publicRating: before.rating,
      ratingCount: before.ratingCount,
      stats,
      rawBefore: before.rawScore,
      rawAfter: after.rawScore,
      scoreBefore: before.score,
      scoreAfter: after.score,
      scoreDelta: Math.round((after.score - before.score) * 10) / 10,
      breakdownBefore: before.breakdown,
      breakdownAfter: after.breakdown
    });
  }

  const beforeSorted = [...evaluated].sort((a, b) => b.rawBefore - a.rawBefore || a.sitterId.localeCompare(b.sitterId));
  const afterSorted = [...evaluated].sort((a, b) => b.rawAfter - a.rawAfter || a.sitterId.localeCompare(b.sitterId));

  const rankBeforeMap = new Map(beforeSorted.map((row, idx) => [row.sitterId, idx + 1]));
  const rankAfterMap = new Map(afterSorted.map((row, idx) => [row.sitterId, idx + 1]));

  const candidates = afterSorted.map(({ rawBefore: _rb, rawAfter: _ra, ...row }) => {
    const rankBefore = rankBeforeMap.get(row.sitterId);
    const rankAfter = rankAfterMap.get(row.sitterId);
    return {
      ...row,
      rankBefore,
      rankAfter,
      rankDelta: rankBefore - rankAfter
    };
  });

  const maxRankDelta = candidates.reduce((max, c) => Math.max(max, Math.abs(c.rankDelta)), 0);
  const avgAbsScoreDelta = candidates.length
    ? Math.round((candidates.reduce((sum, c) => sum + Math.abs(c.scoreDelta), 0) / candidates.length) * 100) / 100
    : 0;
  const top1Changed = candidates.length > 0 && beforeSorted[0].sitterId !== afterSorted[0].sitterId;

  return {
    mode: 'COHORT_SENSITIVITY',
    readOnly: true,
    asOf: new Date(nowMs).toISOString(),
    baselineSource,
    baselinePolicy,
    candidateWeights: weights,
    scenario: { extraTravelMinutes, busyMinutes, historyCounts },
    excludedInactiveCount: inactiveCount,
    candidates,
    summary: {
      cohortSize: candidates.length,
      top1Changed,
      maxRankDelta,
      avgAbsScoreDelta
    },
    disclaimer: 'Mô phỏng sử dụng dữ liệu outcome thực tế 180/90 ngày kết hợp tham số kịch bản giả định (extraTravelMinutes/busyMinutes); không thay đổi booking/visit và không dự báo nhân quả kết quả vận hành.'
  };
}
