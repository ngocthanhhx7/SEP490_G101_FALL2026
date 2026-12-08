import { Types } from 'mongoose';
import { identityModels } from '../../models/identity.model.js';
import { payrollContractListInput } from '../../validators/payroll.validator.js';
import { vietnamDate } from '../../utils/vietnam-date.js';
import { normalizeVietnamPhone } from '../sms-template.service.js';
import { CONTRACT_TIMELINE_ORDER, NEXT_CONTRACT_START, contractDisplayEndDate } from './contract-display.service.js';

const PAGE_SIZE = 20;
const escapeRegex = value => value.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&');
const newestFirst = { effectiveAt: -1, version: -1, _id: -1 };
const HISTORY_LIMIT = 50;

/**
 * Contract directory (UC-21): one row per pet sitter. The row shows the contract in force, or the newest contract when
 * none is in force; earlier and upcoming signings of the same sitter are listed in `history`, newest first.
 * Tabs, counts, the type filter and pagination apply to that row contract, so they count pet sitters.
 */
export function createContractDirectory({ connection, Contract, phoneLookup }) {
  return async function listContracts(query, asOf) {
    const { userId, tab, search, employmentType, page } = payrollContractListInput(query);
    const phone = search && normalizeVietnamPhone(search);
    const contact = phone && phoneLookup
      ? await identityModels(connection).Contact.findOne({ channel: 'PHONE', state: 'VERIFIED', lookupKey: phoneLookup(phone) })
        .select('userId').maxTimeMS(5000).lean()
      : null;
    const match = { supersededAt: null, signedAt: { $lte: asOf }, ...(userId && { employeeId: new Types.ObjectId(userId) }) };
    const searchPattern = search && new RegExp(escapeRegex(search), 'i');
    const [result] = await Contract.aggregate([
      { $match: match },
      { $project: {
        employeeId: 1, employmentType: 1, monthlyBaseVnd: 1, effectiveAt: 1, endsAt: 1, endsOn: 1, version: 1,
        employeeCode: {
          $let: {
            vars: { trimmed: { $cond: [{ $eq: [{ $type: '$employeeCode' }, 'string'] }, { $trim: { input: '$employeeCode' } }, ''] } },
            in: { $cond: [{ $ne: ['$$trimmed', ''] }, '$$trimmed', null] }
          }
        }
      } },
      { $setWindowFields: {
        partitionBy: '$employeeId', sortBy: CONTRACT_TIMELINE_ORDER,
        output: {
          nextEffectiveAt: NEXT_CONTRACT_START,
          sitterCode: { $max: '$employeeCode', window: { documents: ['unbounded', 'unbounded'] } }
        }
      } },
      { $lookup: { from: 'users', localField: 'employeeId', foreignField: '_id', pipeline: [
        { $match: { roles: 'PET_SITTER', synthetic: { $ne: true } } }, { $project: { displayName: 1 } }
      ], as: 'employee' } },
      { $unwind: '$employee' },
      { $set: { employeeCode: { $ifNull: ['$employeeCode', '$sitterCode', null] } } },
      ...(searchPattern ? [{ $match: { $or: [
        { 'employee.displayName': searchPattern }, { employeeCode: searchPattern }, ...(contact ? [{ employeeId: contact.userId }] : [])
      ] } }] : []),
      { $set: { status: { $switch: { branches: [
        { case: { $gt: ['$effectiveAt', asOf] }, then: 'UPCOMING' },
        { case: { $or: [
          { $and: [{ $ne: [{ $ifNull: ['$endsAt', null] }, null] }, { $lte: ['$endsAt', asOf] }] },
          { $and: [{ $ne: ['$nextEffectiveAt', null] }, { $lte: ['$nextEffectiveAt', asOf] }] }
        ] }, then: 'ENDED' }
      ], default: 'ACTIVE' } } } },
      { $sort: newestFirst },
      { $group: {
        _id: '$employeeId', employee: { $first: '$employee' }, employeeCode: { $first: '$employeeCode' },
        contracts: { $push: { _id: '$_id', version: '$version', employmentType: '$employmentType', monthlyBaseVnd: '$monthlyBaseVnd',
          effectiveAt: '$effectiveAt', endsAt: '$endsAt', endsOn: '$endsOn', nextEffectiveAt: '$nextEffectiveAt', status: '$status' } }
      } },
      { $set: { primary: { $ifNull: [
        { $first: { $filter: { input: '$contracts', cond: { $eq: ['$$this.status', 'ACTIVE'] } } } }, { $first: '$contracts' }
      ] } } },
      { $set: { status: '$primary.status' } },
      ...(employmentType ? [{ $match: { 'primary.employmentType': employmentType } }] : []),
      { $facet: {
        counts: [{ $group: { _id: '$status', total: { $sum: 1 } } }],
        items: [
          ...(tab === 'ALL' ? [] : [{ $match: { status: tab } }]),
          { $sort: { 'primary.effectiveAt': -1, 'primary.version': -1, _id: -1 } }, { $skip: (page - 1) * PAGE_SIZE }, { $limit: PAGE_SIZE },
          { $set: { contracts: { $slice: ['$contracts', HISTORY_LIMIT] } } }
        ]
      } }
    ]).option({ maxTimeMS: 5000, allowDiskUse: true });

    const counts = { active: 0, ended: 0, all: 0 };
    for (const count of result.counts) {
      counts.all += count.total;
      if (count._id !== 'UPCOMING') counts[count._id.toLowerCase()] = count.total;
    }
    const contractView = contract => ({
      id: String(contract._id), version: contract.version, employmentType: contract.employmentType, monthlyBaseVnd: contract.monthlyBaseVnd,
      effectiveOn: vietnamDate(contract.effectiveAt), endsOn: contractDisplayEndDate(contract, contract.nextEffectiveAt), status: contract.status
    });
    const items = result.items.map(row => ({
      ...contractView(row.primary), employeeId: String(row._id), employeeName: row.employee.displayName ?? '—',
      employeeCode: row.employeeCode ?? null,
      // Every other signing of this sitter, newest first (an upcoming replacement comes before the contract in force).
      history: row.contracts.filter(contract => String(contract._id) !== String(row.primary._id)).map(contractView)
    }));
    return { items, counts, asOf, page, pageSize: PAGE_SIZE };
  };
}
