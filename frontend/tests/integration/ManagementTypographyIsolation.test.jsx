import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { RoleDashboardLayout } from '../../src/layouts/RoleDashboardLayout.jsx';

const FRONTEND_ROOT = path.resolve(process.cwd());
const MANAGEMENT_CSS_DIRS = [
  'src/pages/admin',
  'src/pages/staff',
  'src/pages/sitter',
  'src/pages/dashboards',
  'src/pages/account',
  'src/pages/incidents',
  'src/pages/notifications'
];
const MANAGEMENT_EXTRA_CSS_FILES = [
  'src/layouts/role-dashboard-layout.css',
  'src/styles/workspaces.css',
  'src/styles/storefront.css'
];

function collectCssFiles(dir) {
  const abs = path.join(FRONTEND_ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const entries = fs.readdirSync(abs, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectCssFiles(rel);
    return entry.name.endsWith('.css') ? [rel] : [];
  });
}

describe('Management Typography Isolation', () => {
  test.each([
    ['ADMIN', 'Điều hướng quản trị'],
    ['STAFF', 'Điều hướng nhân viên'],
    ['SALE_STAFF', 'Điều hướng bán hàng'],
    ['PET_SITTER', 'Điều hướng người chăm sóc']
  ])('role %s renders management shell without customer decorative typography class', async (role, navLabel) => {
    const adapter = {
      resolve: async () => ({
        status: 'authenticated',
        user: { id: `${role.toLowerCase()}-1`, displayName: 'Nhân sự kiểm thử', roles: [role] },
        getCsrfToken: () => 'csrf'
      })
    };
    const { container } = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <SessionProvider adapter={adapter}>
          <RoleDashboardLayout role={role}>
            <h1>Tiêu đề trang quản lý</h1>
          </RoleDashboardLayout>
        </SessionProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Tiêu đề trang quản lý' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: new RegExp(navLabel) })).toBeInTheDocument();
    expect(container.querySelector('.pwc-customer-typography')).toBeNull();
  });

  test('CUSTOMER role retains pwc-customer-typography wrapper', async () => {
    const adapter = {
      resolve: async () => ({
        status: 'authenticated',
        user: { id: 'customer-1', displayName: 'Khách thử nghiệm', roles: ['CUSTOMER'] },
        getCsrfToken: () => 'csrf'
      })
    };
    const { container } = render(
      <MemoryRouter initialEntries={['/customer']}>
        <SessionProvider adapter={adapter}>
          <RoleDashboardLayout role="CUSTOMER">
            <h1>Trang khách hàng</h1>
          </RoleDashboardLayout>
        </SessionProvider>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Trang khách hàng' })).toBeVisible();
    expect(container.querySelector('.pwc-customer-typography')).not.toBeNull();
  });

  test('management and shared CSS files do not apply FC DK Cool Crayon or --pwc-font-display font-family', () => {
    const cssFiles = [
      ...MANAGEMENT_CSS_DIRS.flatMap(collectCssFiles),
      ...MANAGEMENT_EXTRA_CSS_FILES.filter((file) => fs.existsSync(path.join(FRONTEND_ROOT, file)))
    ];
    expect(cssFiles.length).toBeGreaterThan(15);

    const violations = [];
    for (const relPath of cssFiles) {
      const content = fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf8');
      if (/FC DK Cool Crayon/i.test(content)) {
        violations.push(`${relPath}: references FC DK Cool Crayon`);
      }
      if (/font-family\s*:[^;]*var\(--pwc-font-display\)/i.test(content)) {
        violations.push(`${relPath}: sets font-family using var(--pwc-font-display)`);
      }
    }
    expect(violations).toEqual([]);
  });
});
