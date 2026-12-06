"""Offline gate regressions for delegated production migration wrapper."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/deployment/run-delegated-migration.py'


def load():
    spec = importlib.util.spec_from_file_location('run_delegated_migration', SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class DelegatedMigrationWrapperTests(unittest.TestCase):
    def setUp(self):
        self.module = load()
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.shared = self.root / 'shared'
        self.approvals = self.shared / 'unified-migration'
        self.delegated = self.shared / 'delegated-execution'
        (self.approvals / 'batch-3').mkdir(parents=True)
        (self.delegated / 'grants').mkdir(parents=True)
        (self.delegated / 'batches/batch-3').mkdir(parents=True)
        self.sha = 'a' * 40
        self.grant_id = 'pwc-cutover-20261206'
        self.backup_bytes = b'encrypted-backup-payload'
        self.backup_sha = 'b' * 64
        self.enc_sha = hashlib.sha256(self.backup_bytes).hexdigest()

        (self.approvals / 'backup.enc').write_bytes(self.backup_bytes)
        (self.approvals / 'verified-backup.json').write_text(json.dumps({
            'archiveSha256': self.backup_sha,
            'sourceRevision': self.sha,
            'database': 'paw_world_care',
            'encryptedFile': 'backup.enc',
            'encryptedSha256': self.enc_sha,
            'verifiedAt': datetime.now(timezone.utc).isoformat(),
        }))
        (self.approvals / 'batch-3/manifest.json').write_text(json.dumps({
            'batchId': 'batch-3',
            'operationId': 'PWC-UNIFIED-BATCH-3',
            'operations': [],
        }))
        (self.delegated / 'grants' / f'{self.grant_id}.json').write_text(json.dumps({
            'grantId': self.grant_id,
            'status': 'ACTIVE',
            'revokedAt': None,
        }))
        (self.delegated / 'grants' / f'{self.grant_id}.pub.pem').write_text(
            '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----\n'
        )
        (self.delegated / 'batches/batch-3/apply.json').write_text(json.dumps({
            'approval': {'backupSha256': self.backup_sha},
            'signature': 'sig',
        }))

        self.addCleanup(patch.stopall)
        patch.object(self.module, 'ROOT', self.root).start()
        patch.object(self.module, 'SHARED', self.shared).start()
        patch.object(self.module, 'APPROVALS', self.approvals).start()
        patch.object(self.module, 'DELEGATED', self.delegated).start()
        patch.object(self.module, 'root_file', lambda p, limit, private=False: Path(p).read_bytes()).start()
        patch.object(self.module, 'active_container', lambda: (self.sha, 'c' * 64)).start()

    def test_plan_succeeds_non_interactively_without_session_token(self):
        fake_proc = MagicMock(returncode=0, stdout=b'{"state":"PLANNED","changed":0}', stderr=b'')
        with patch.object(self.module.subprocess, 'run', return_value=fake_proc) as run_mock:
            out = self.module.run(self.grant_id, 'batch-3', 'plan')
        self.assertEqual(out['state'], 'PLANNED')
        sent = json.loads(run_mock.call_args.kwargs['input'].decode())
        self.assertEqual(sent['mode'], 'plan')
        self.assertEqual(sent['revision'], self.sha)
        self.assertNotIn('sessionToken', sent)

    def test_apply_requires_fresh_backup_and_passes_signed_envelope(self):
        fake_proc = MagicMock(returncode=0, stdout=b'{"state":"APPLIED","changed":84}', stderr=b'')
        with patch.object(self.module.subprocess, 'run', return_value=fake_proc) as run_mock:
            out = self.module.run(self.grant_id, 'batch-3', 'apply')
        self.assertEqual(out['state'], 'APPLIED')
        sent = json.loads(run_mock.call_args.kwargs['input'].decode())
        self.assertEqual(sent['verifiedBackupSha256'], self.backup_sha)
        self.assertEqual(sent['signature'], 'sig')

    def test_stale_backup_blocks_apply(self):
        backup_meta = json.loads((self.approvals / 'verified-backup.json').read_text())
        backup_meta['verifiedAt'] = '2020-01-01T00:00:00Z'
        (self.approvals / 'verified-backup.json').write_text(json.dumps(backup_meta))
        with self.assertRaisesRegex(RuntimeError, 'VERIFIED_BACKUP_STALE'):
            self.module.run(self.grant_id, 'batch-3', 'apply')

    def test_revoke_marks_grant_revoked_and_blocks_execution(self):
        with patch.object(self.module.os, 'geteuid', create=True, return_value=0), \
             patch.object(self.module.os, 'fchown', create=True) as fchown_mock:
            res = self.module.revoke_grant(self.grant_id)
        self.assertEqual(res['state'], 'REVOKED')
        self.assertTrue(fchown_mock.called)
        self.assertEqual(fchown_mock.call_args.args[1:], (0, 0))
        stored = json.loads((self.delegated / 'grants' / f'{self.grant_id}.json').read_text())
        self.assertEqual(stored['status'], 'REVOKED')
        self.assertIsInstance(stored['revokedAt'], int)
        with self.assertRaisesRegex(RuntimeError, 'DELEGATED_GRANT_REVOKED'):
            self.module.run(self.grant_id, 'batch-3', 'plan')

    def test_non_root_execution_is_rejected(self):
        with patch.object(self.module.os, 'geteuid', create=True, return_value=1000):
            with self.assertRaisesRegex(RuntimeError, 'ROOT_REQUIRED'):
                self.module.main(['run-delegated-migration.py', self.grant_id, 'batch-3', 'plan'])

    def test_invalid_grant_id_and_batch_args_are_rejected(self):
        with self.assertRaisesRegex(RuntimeError, 'INVALID_GRANT_ID'):
            self.module.run('../etc/passwd', 'batch-3', 'plan')
        with self.assertRaisesRegex(RuntimeError, 'INVALID_BATCH'):
            self.module.run(self.grant_id, 'batch-1', 'plan')
        with self.assertRaisesRegex(RuntimeError, 'INVALID_MODE'):
            self.module.run(self.grant_id, 'batch-3', 'drop')


if __name__ == '__main__':
    unittest.main()
