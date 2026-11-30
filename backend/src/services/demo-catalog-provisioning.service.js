import { Types } from 'mongoose';
import { createCatalogChange } from '../models/catalog-change-provenance.model.js';
import { demoCatalogKey, demoServiceCatalog, demoTraits, demoPricingPolicy } from '../constants/demo-service-catalog.js';
import { initialServiceCatalog } from '../constants/initial-service-catalog.js';
import { initialServiceDetails } from '../constants/initial-service-details.js';
import { provisionInitialCatalog } from './initial-catalog-provisioning.service.js';
import { provisionServicePresentation } from './service-presentation.service.js';
import { pricingModels } from '../models/pricing.model.js';
import { petCareModels } from '../models/pet-care.model.js';
import { referenceCatalogSource } from '../models/reference-catalog-source.js';
import { provisionReferenceCatalogStorage } from './reference-catalog-storage.service.js';

export async function provisionDemoCatalog({ connection, clock = Date.now, referenceCatalog }) {
  const { PetTrait } = petCareModels(connection, { referenceCatalog });
  if (referenceCatalogSource(connection) === 'target') await provisionReferenceCatalogStorage(connection.db);
  const catalog = await provisionInitialCatalog({ connection, clock, entries: demoServiceCatalog,
    runKey: demoCatalogKey + '-services', authorization: 'Owner requested the demo service sheet and confirmed combo/weight rules on 2026-10-30' });
  const vet = initialServiceCatalog.find(item => item.code === 'vet-escort');
  const vetKey = 'pawworld-vet-escort-2026-12-01-v1';
  await provisionInitialCatalog({ connection, clock, entries: [vet], runKey: vetKey + '-service',
    authorization: 'Restore the original vet escort under Report 3 UC-25' });
  const { PricingPolicy } = pricingModels(connection);
  for (const model of [PricingPolicy, ...(referenceCatalogSource(connection) === 'legacy' ? [PetTrait] : [])]) { await model.createCollection(); await model.createIndexes(); }
  const runs = connection.collection('catalogprovisioningruns');
  const result = await connection.transaction(async session => {
    if (await runs.findOne({ key: demoCatalogKey }, { session })) return { state: 'ALREADY_APPLIED' };
    const runId = new Types.ObjectId(), now = new Date(clock()), skipped = [], retired = [];
    for (const item of demoServiceCatalog) {
      const service = await connection.models.Service.findOne({ code: item.code }).session(session).lean();
      const serviceId = service._id;
      const details = { category: item.category, locations: item.locations,
        ...(item.durationMinutes ? { durationMinutes: item.durationMinutes } : {}), preparation: ['Cung cấp tình trạng sức khỏe, thói quen và nhu cầu của bé.',
          'Xác nhận lịch và địa điểm thực hiện trước khi đặt dịch vụ.'],
        exclusions: ['Thuốc, viện phí và điều trị thú y.', 'Công việc ngoài phạm vi chưa được xác nhận.'],
        faq: [{ question: 'Giá cuối cùng được tính như thế nào?', answer: 'Tiền dịch vụ theo đơn vị công bố, trừ combo rồi cộng phụ phí theo nhóm và phí bậc giá. Báo giá được xác nhận trước khi đặt.' }],
        provisioningRunId: runId, updatedAt: now };
      // Add newly introduced metadata to the earlier migration without replacing its copy.
      const initialDetailsRun = await runs.findOne({ key: 'pawworld-service-details-v1' }, { session });
      await provisionServicePresentation({ connection, serviceId, details, session,
        fillOwnerId: initialDetailsRun?._id, fillMissing: ['category', 'locations', 'durationMinutes'] });
      const prior = await PricingPolicy.findOne({ serviceId }).sort({ version: -1 }).session(session).lean();
      if (prior && prior.approvalSource !== 'USER_REQUEST_2026_10_24') skipped.push({ code: item.code, reason: 'EXISTING_PRICING_POLICY' });
      else await PricingPolicy.create([{ serviceId, version: (prior?.version || 0) + 1, status: 'APPROVED', effectiveAt: now, approvedAt: now,
        approvalSource: demoCatalogKey, reason: 'Sheet demo, combo and weight boundaries confirmed by owner; previous snapshots stay immutable.', ...demoPricingPolicy(item) }], { session });
    }
    for (const [code, label] of demoTraits) await PetTrait.updateOne({ code }, { $setOnInsert: { code, label, species: ['DOG', 'CAT'],
      explanation: 'Đặc điểm theo bảng dịch vụ demo được chủ dự án cung cấp.', active: true } }, { session, upsert: true, runValidators: true });
    // Retire only untouched migration-owned legacy entries; keep Admin versions and booking history.
    for (const code of ['home-visit']) {
      const service = await connection.models.Service.findOne({ code }).session(session).lean();
      if (!service) continue;
      const versions = await connection.models.ServiceVersion.find({ serviceId: service._id }).session(session).lean();
      const latest = versions.sort((a, b) => b.version - a.version)[0];
      if (!latest || versions.length !== 1 || !latest.reason.startsWith('Owner-authorized initial catalog provisioning')) {
        skipped.push({ code, reason: 'ADMIN_SERVICE_VERSION_PRESERVED' }); continue;
      }
      const { _id, ...previous } = latest; void _id;
      const reason = 'Owner replaced initial catalogue with demo sheet services; retain historical versions.';
      await connection.models.ServiceVersion.create([{ ...previous, version: latest.version + 1, state: 'INACTIVE', effectiveAt: now,
        changeAudit: createCatalogChange('SERVICE_VERSIONED', ['state']), changedBy: runId, reason, recordedAt: now }], { session });
      retired.push(code);
    }
    await runs.insertOne({ _id: runId, key: demoCatalogKey, actorKind: 'SYSTEM_MIGRATION', createdAt: now,
      source: '17FHTYg-Zv_5MkVKA6kyGR7_QkLYUdhVorqLLpbTsY_0/gid=1530430300', skipped, retired }, { session });
    return { state: 'APPLIED', skipped, retired };
  });
  const vetEscort = await connection.transaction(async session => {
    if (await runs.findOne({ key: vetKey }, { session })) return { state: 'ALREADY_APPLIED' };
    const service = await connection.models.Service.findOne({ code: vet.code }).session(session).lean();
    const runId = new Types.ObjectId(), now = new Date(clock());
    const earlierDemo = await runs.findOne({ key: demoCatalogKey }, { session });
    const initialDetails = await runs.findOne({ key: 'pawworld-service-details-v1' }, { session });
    const latest = await connection.models.ServiceVersion.findOne({ serviceId: service._id }).sort({ version: -1 }).session(session).lean();
    let restored = false;
    if (latest?.state === 'INACTIVE' && String(latest.changedBy) === String(earlierDemo?._id)
      && earlierDemo?.retired?.includes(vet.code)) {
      const { _id, ...record } = latest; void _id;
      await connection.models.ServiceVersion.create([{ ...record, version: latest.version + 1, state: 'ACTIVE', effectiveAt: now,
        changeAudit: createCatalogChange('SERVICE_VERSIONED', ['state']), changedBy: runId,
        reason: 'Restore the published vet escort under Report 3 UC-25', recordedAt: now }], { session });
      restored = true;
    }
    const { category, locations, durationMinutes } = vet;
    await provisionServicePresentation({ connection, serviceId: service._id, session,
      details: { ...initialServiceDetails[vet.code], category, locations, durationMinutes, provisioningRunId: runId, updatedAt: now },
      fillOwnerId: initialDetails?._id, fillMissing: ['category', 'locations', 'durationMinutes'] });
    if (!await PricingPolicy.exists({ serviceId: service._id }).session(session)) {
      await PricingPolicy.create([{ serviceId: service._id, version: 1, status: 'APPROVED', effectiveAt: now, approvedAt: now,
        approvalSource: vetKey, reason: 'Restore the original vet escort price and the approved demo calculation rules.',
        ...demoPricingPolicy(vet) }], { session });
    }
    await runs.insertOne({ _id: runId, key: vetKey, actorKind: 'SYSTEM_MIGRATION', createdAt: now,
      source: 'Report 3 UC-25 and the original vet escort catalog entry', restored }, { session });
    return { state: 'APPLIED', restored };
  });
  return { catalog, ...result, vetEscort };
}
