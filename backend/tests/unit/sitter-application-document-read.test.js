import { expect, jest, test } from '@jest/globals';
import { createSitterApplicationService } from '../../src/services/sitter-application.service.js';

test('Admin can read an application document after 20 views; every request is audited', async () => {
  const applicationId = 'a'.repeat(24), actorId = 'b'.repeat(24), documentId = 'front-document';
  const actor = { userId: actorId, roles: ['ADMIN'], state: 'ACTIVE' };
  const application = { state: 'UNDER_REVIEW', privateDocuments: [{ documentId, storageRef: 'private-ref' }] };
  const Audit = { create: jest.fn().mockResolvedValue({}) };
  const readDocument = jest.fn().mockResolvedValue({ body: Buffer.from('image'), contentType: 'image/png' });
  const service = createSitterApplicationService({
    connection: { transaction: jest.fn() },
    Applicant: { findOne: jest.fn(() => ({ select: () => ({ lean: async () => application }) })) },
    User: {}, Audit, SitterStatus: {},
    contactCrypto: { lookup() {}, encrypt() {}, decrypt() {} },
    privateMedia: { readDocument }, lookupSecret: 's'.repeat(32), cursorSecret: 's'.repeat(32),
    employmentDocuments: { activate() {} }
  });
  const input = { applicationId, documentId, actor, correlationId: 'synthetic-request' };

  await expect(service.readDocument({ ...input, actor: { ...actor, roles: ['CUSTOMER'] } }))
    .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  expect(readDocument).not.toHaveBeenCalled();
  for (let index = 0; index < 21; index += 1) {
    await expect(service.readDocument(input)).resolves.toMatchObject({ contentType: 'image/png' });
  }
  expect(readDocument).toHaveBeenCalledTimes(21);
  expect(Audit.create).toHaveBeenCalledTimes(21);
  expect(Audit.create).toHaveBeenLastCalledWith(expect.objectContaining({
    action: 'APPLICATION_DOCUMENT_REQUESTED', documentId, correlationId: 'synthetic-request'
  }));
});
