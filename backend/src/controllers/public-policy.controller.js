import { AppError, metadata } from '../utils/app-error.js';

const legalSlugs = new Set(['privacy', 'terms']);
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const policyDate = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh'
});

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => htmlEntities[character]);
}

function renderLegalPolicy(policy, slug) {
  const title = escapeHtml(policy.title);
  const sections = policy.sections.map(({ heading, paragraphs = [], items = [] }) => {
    const text = paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join('\n');
    const list = items.map(item => `<li>${escapeHtml(item)}</li>`).join('\n');
    return `<section><h2>${escapeHtml(heading)}</h2>\n${text}${list ? `\n<ul>${list}</ul>` : ''}</section>`;
  }).join('\n');
  const effectiveDate = policyDate.format(policy.effectiveAt);

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Paw World Care</title>
</head>
<body>
<main><article>
<header><p>Paw World Care</p><h1>${title}</h1>
<p>Hiệu lực từ <time datetime="${policy.effectiveAt.toISOString()}">${effectiveDate}</time></p>
<p>${escapeHtml(policy.purpose)}</p></header>
${sections}
</article>
<p><a href="/policies/${slug}">Xem chính sách trên Paw World Care</a></p>
</main>
</body>
</html>`;
}

export function createPublicPolicyController({ service, purchasePolicy }) {
  return {
    getPublicPolicies: async (req, res) =>
      res.json({ data: await service.list(), meta: metadata(req) }),
    getLegalPolicy: async (req, res) => {
      const { slug } = req.params;
      const policy = legalSlugs.has(slug) ? await service.current(slug) : null;
      if (!policy) throw new AppError(404, 'POLICY_NOT_AVAILABLE', 'Current policy is not available');

      res.set('Cache-Control', 'no-store');
      res.set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
      res.type('html').send(renderLegalPolicy(policy, slug));
    },
    getPurchasePolicy: async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json({ data: await purchasePolicy.read(), meta: metadata(req) });
    },
    getPublicPolicyVersion: async (req, res) => {
      const data = await service.readVersion(req.params.slug, req.params.version);
      res.json({ data, meta: metadata(req) });
    }
  };
}
