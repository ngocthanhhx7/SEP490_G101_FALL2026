import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EmployeeInvitationsPage } from '../../src/pages/sitter/EmployeeInvitationsPage.jsx';
import { SitterAssignmentsPage } from '../../src/pages/sitter/SitterAssignmentsPage.jsx';

const SERVER_NOW = '2026-12-06T08:00:00.000Z';
const AT_16_MIN = '2026-12-06T08:16:00.000Z';
const AT_15_MIN = '2026-12-06T08:15:00.000Z';

function buildOffer(id, deadline, overrides = {}) {
  return {
    id,
    visitId: `visit-${id}`,
    sitterId: 'sitter-1',
    state: 'PENDING',
    version: 1,
    offeredAt: '2026-12-06T07:00:00.000Z',
    deadline,
    startAt: '2026-12-07T02:00:00.000Z',
    endAt: '2026-12-07T03:00:00.000Z',
    serviceName: `Dịch vụ ${id}`,
    areaCode: 'Q1',
    areaLabel: 'Quận 1',
    pets: [
      { id: 'pet-cared', name: 'Milo', species: 'DOG', previouslyCared: true },
      { id: 'pet-new', name: 'Bơ', species: 'CAT' }
    ],
    canRespond: true,
    ...overrides
  };
}

describe('IT-N07 (IT-MAS-04) and IT-N06 (IT-MAS-01) offer cards', () => {
  test('EmployeeInvitationsPage marks <=15m offer urgent (red frame), keeps 16m non-urgent, shows time left and previously cared pet badge', async () => {
    const offer16 = buildOffer('offer-16m', AT_16_MIN, {
      serviceName: 'Chăm sóc 16 phút',
      pets: [{ id: 'pet-new', name: 'Bơ', species: 'CAT' }]
    });
    const offer15 = buildOffer('offer-15m', AT_15_MIN, {
      serviceName: 'Chăm sóc 15 phút',
      pets: [{ id: 'pet-cared', name: 'Milo', species: 'DOG', previouslyCared: true }]
    });
    const api = {
      offers: jest.fn().mockResolvedValue({
        data: { items: [offer16, offer15], nextCursor: null, limit: 20, serverNow: SERVER_NOW },
        meta: { serverNow: SERVER_NOW }
      }),
      assignments: jest.fn().mockResolvedValue({ data: { items: [], nextCursor: null } })
    };

    render(
      <MemoryRouter>
        <EmployeeInvitationsPage api={api} />
      </MemoryRouter>
    );

    const row16 = (await screen.findByText(/Chăm sóc 16 phút/)).closest('tr');
    const row15 = screen.getByText(/Chăm sóc 15 phút/).closest('tr');

    expect(row16).not.toHaveAttribute('data-urgent', 'true');
    expect(row16).not.toHaveClass('sitter-offer-row--urgent');
    expect(row15).toHaveAttribute('data-urgent', 'true');
    expect(row15).toHaveClass('sitter-offer-row--urgent');

    expect(row16).toHaveTextContent(/Còn 16 phút/);
    expect(row15).toHaveTextContent(/Còn 15 phút/);

    expect(row15).toHaveTextContent('Bạn từng chăm thú này');
    expect(row16).not.toHaveTextContent('Bạn từng chăm thú này');
  });

  test('SitterAssignmentsPage marks <=15m offer card urgent, keeps 16m normal, shows time left and previously cared pet badge', async () => {
    const offer16 = buildOffer('offer-16m', AT_16_MIN, {
      serviceName: 'Dắt chó 16 phút',
      pets: [{ id: 'pet-new', name: 'Bơ', species: 'CAT' }]
    });
    const offer15 = buildOffer('offer-15m', AT_15_MIN, {
      serviceName: 'Dắt chó 15 phút',
      pets: [{ id: 'pet-cared', name: 'Milo', species: 'DOG', previouslyCared: true }]
    });
    const api = {
      listOffers: jest.fn().mockResolvedValue({
        data: { items: [offer16, offer15], nextCursor: null, limit: 20, serverNow: SERVER_NOW },
        meta: { serverNow: SERVER_NOW }
      }),
      listAssignments: jest.fn().mockResolvedValue({ data: { items: [], nextCursor: null, limit: 20 } })
    };

    render(
      <MemoryRouter>
        <SitterAssignmentsPage api={api} createOperationKey={() => 'op-key-12345678'} />
      </MemoryRouter>
    );

    const card16 = (await screen.findByText('Dắt chó 16 phút')).closest('button');
    const card15 = screen.getByText('Dắt chó 15 phút').closest('button');

    expect(card16).not.toHaveAttribute('data-urgent', 'true');
    expect(card16).not.toHaveClass('is-urgent');
    expect(card15).toHaveAttribute('data-urgent', 'true');
    expect(card15).toHaveClass('is-urgent');

    expect(card16).toHaveTextContent(/Còn 16 phút/);
    expect(card15).toHaveTextContent(/Còn 15 phút/);
    expect(card15).toHaveTextContent('Bạn từng chăm thú này');
    expect(card16).not.toHaveTextContent('Bạn từng chăm thú này');
  });
});
