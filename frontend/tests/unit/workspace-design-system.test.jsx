import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  NavigationTabs,
  PageHeader,
  SegmentedControl,
  StatusBadge,
  StatusFilter
} from '../../src/components/workspace/index.js';
import { Button } from '../../src/components/ui/Button.jsx';

describe('Workspace Design System & Shared Patterns', () => {
  test('PageHeader renders title, description, and actions cleanly', () => {
    render(
      <PageHeader
        id="ws-title"
        title="Dịch vụ và giá"
        description="Danh mục chăm sóc, giá áp dụng và ưu đãi nhiều buổi."
        actions={<Button>Tạo dịch vụ</Button>}
      />
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Dịch vụ và giá' })).toHaveAttribute('id', 'ws-title');
    expect(screen.getByText('Danh mục chăm sóc, giá áp dụng và ưu đãi nhiều buổi.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Tạo dịch vụ' })).toBeVisible();
  });

  test('NavigationTabs switches active tab and exposes tablist semantics', () => {
    const onChange = jest.fn();
    render(
      <NavigationTabs
        label="Phân hệ đánh giá"
        activeId="products"
        onChange={onChange}
        items={[
          { id: 'overview', label: 'Tổng quan' },
          { id: 'products', label: 'Sản phẩm' },
          { id: 'sitters', label: 'Pet Sitter' }
        ]}
      />
    );
    expect(screen.getByRole('tablist', { name: 'Phân hệ đánh giá' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Sản phẩm' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Pet Sitter' }));
    expect(onChange).toHaveBeenCalledWith('sitters');
  });

  test('StatusFilter renders count suffixes and active state', () => {
    const onChange = jest.fn();
    render(
      <StatusFilter
        label="Trạng thái"
        activeId="OPEN"
        onChange={onChange}
        items={[
          { id: 'OPEN', label: 'Đang mở', count: 2 },
          { id: 'DONE', label: 'Đã xử lý', count: 5 }
        ]}
      />
    );
    const openBtn = screen.getByRole('button', { name: 'Đang mở (2)' });
    expect(openBtn).toHaveAttribute('aria-pressed', 'true');
    expect(openBtn).toHaveClass('is-active');
    fireEvent.click(screen.getByRole('button', { name: 'Đã xử lý (5)' }));
    expect(onChange).toHaveBeenCalledWith('DONE');
  });

  test('SegmentedControl and StatusBadge render expected roles and tones', () => {
    const onChange = jest.fn();
    render(
      <>
        <SegmentedControl
          label="Khoảng thời gian"
          value="30"
          onChange={onChange}
          options={[
            { value: '7', label: '7 ngày' },
            { value: '30', label: '30 ngày' }
          ]}
        />
        <StatusBadge tone="success">Hoàn thành</StatusBadge>
      </>
    );
    expect(screen.getByRole('button', { name: '30 ngày' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '7 ngày' }));
    expect(onChange).toHaveBeenCalledWith('7');
    expect(screen.getByText('Hoàn thành')).toHaveClass('pwc-badge--success');
  });

  test('Button supports accent variant for brand-yellow emphasis', () => {
    render(<Button variant="accent">Tiếp tục</Button>);
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveClass('pwc-button--accent');
  });

  test('Design tokens and CSS invariants satisfy AGENTS.md and Design System rules', () => {
    const root = globalThis.process.cwd();
    const tokensCss = readFileSync(resolve(root, 'src/styles/tokens.css'), 'utf8');
    const baseCss = readFileSync(resolve(root, 'src/styles/base.css'), 'utf8');
    const faultyClaimsCss = readFileSync(resolve(root, 'src/pages/admin/faulty-product-claims.css'), 'utf8');

    expect(tokensCss).toContain('--pwc-primary: #49267d');
    expect(tokensCss).toContain('--pwc-text-primary: #211532');
    expect(tokensCss).toContain('--pwc-ws-h1-size: 1.625rem');
    expect(tokensCss).toContain(".pwc-customer-typography {\n  --pwc-font-display: 'FC DK Cool Crayon', var(--pwc-font-body);");
    expect(baseCss).toContain('font-weight: 700;');
    expect(baseCss).toContain('appearance: none;');
    expect(faultyClaimsCss).not.toContain('#1f6f54');
  });
});
