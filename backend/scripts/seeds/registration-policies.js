import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import { publicPolicyVersionModel } from '../../src/models/public-policy-version.model.js';

const booking = process.argv.includes('--booking-responsibility');
const accountEotp = process.argv.includes('--account-eotp');
const accountV2 = process.argv.includes('--account-otp');
const accountOtp = accountEotp || accountV2;
if ([booking, accountV2, accountEotp].filter(Boolean).length > 1) throw new Error('Select one policy publication at a time');
const accountFilename = accountEotp ? 'account-otp-policy-v3.md' : 'account-otp-policy-v2.md';
const sourceRef = accountOtp ? 'backend/data/policies/' + accountFilename
  : booking ? 'doc/requirements/booking-responsibility-policy-v1.md'
    : 'doc/requirements/registration-terms-privacy-proposal-v1.md';
const approvedBy = booking ? 'Admin Paw World' : 'Nguyễn Ngọc Thành (@ngocthanhhx7)';
const bookingEffectiveAt = new Date('2026-12-01T00:00:00+07:00');
const policyPath = accountOtp ? '../../data/policies/' + accountFilename
  : booking ? '../../data/policies/booking-responsibility-policy-v1.md' : '../../../' + sourceRef;
const source = await readFile(new URL(policyPath, import.meta.url), 'utf8');
const blocks = source.split(/^## /m).slice(1);
if (booking ? blocks.length !== 1 || !source.includes('Người duyệt **Admin Paw World**')
  : blocks.length !== 2 || (!accountOtp && !source.includes('Duyệt hai bản và xuất bản cho đăng ký')))
  throw new Error('Approved policy source is required');
const policies = blocks.map((block, index) => {
  const [title, ...parts] = block.trim().split(/^### /m);
  const sections = parts.map(part => {
    const [heading, ...body] = part.trim().split('\n');
    return { heading: heading.trim(), paragraphs: body.join('\n').trim().split(/\n\s*\n/).filter(Boolean) };
  });
  const content = { title: title.trim(), sections };
  const purpose = accountOtp
    ? ['Quy định về đăng ký, xác thực và sử dụng tài khoản Paw World Care.',
      'Cách Paw World Care thu thập và xử lý dữ liệu khi đăng ký, xác thực hoặc nộp hồ sơ ứng tuyển.'][index]
    : booking ? 'Phạm vi trách nhiệm của Paw World và nghĩa vụ của khách khi đặt lịch.'
      : 'Chính sách đã được Leader duyệt cho đăng ký và ứng tuyển Paw World Care.';
  return { ...content, slug: booking ? 'booking' : index === 0 ? 'terms' : 'privacy',
    versionId: accountEotp ? 'registration-eotp-v3' : accountV2 ? 'registration-2026-12-09-v2'
      : booking ? 'booking-responsibility-2026-12-01-v1' : 'registration-2026-10-15-v1',
    purpose, sourceRef,
    contentHash: createHash('sha256').update(JSON.stringify(accountOtp ? { ...content, purpose } : content)).digest('hex') };
});
const approvalHash = accountOtp ? createHash('sha256').update(JSON.stringify(policies)).digest('hex') : null;
if (!process.argv.includes('--apply')) {
  console.log(JSON.stringify({ state: 'DRY_RUN', ...(accountOtp ? { approvalHash } : {}),
    policies: policies.map(({ slug, versionId, contentHash }) => ({ slug, versionId, contentHash })) }));
} else {
  if (accountOtp && !process.argv.includes('--approved-policy-hash=' + approvalHash))
    throw new Error('Use the approval hash confirmed by the policy owner');
  let connection;
  try {
    connection = await connectDatabase(loadConfig());
    const Policy = publicPolicyVersionModel(connection);
    await Policy.createIndexes();
    const result = await connection.transaction(async session => {
      const now = new Date();
      const published = [];
      for (const policy of policies) {
        const existing = await Policy.findOne({ slug: policy.slug, versionId: policy.versionId }).session(session).lean();
        if (existing) {
          if (existing.contentHash !== policy.contentHash || existing.status !== 'APPROVED') throw new Error('Existing policy differs; use a new approved version');
          published.push({ slug: policy.slug, state: 'UNCHANGED' });
          continue;
        }
        const effectiveAt = booking ? bookingEffectiveAt : now;
        await Policy.create([{ ...policy, status: 'APPROVED', effectiveAt, approvedAt: now,
          approvedBy, expiresAt: null }], { session });
        published.push({ slug: policy.slug, state: 'PUBLISHED', effectiveAt: effectiveAt.toISOString() });
      }
      return published;
    });
    console.log(JSON.stringify({ policies: result }));
  } catch { console.error('Policy publication failed; database details omitted'); process.exitCode = 1; }
  finally { await connection?.close(); }
}
