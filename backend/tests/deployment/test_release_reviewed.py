"""Offline gate regressions; no Docker, network or production files are accessed."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/deployment/release-reviewed.py'


def load():
    spec = importlib.util.spec_from_file_location('release_reviewed', SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ReviewedReleaseTests(unittest.TestCase):
    def setUp(self):
        self.module = load()
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        (self.root / 'shared/release-approvals').mkdir(parents=True)
        (self.root / 'web').mkdir()
        self.web = self.root / 'web/Caddyfile'
        self.web.write_bytes(b'synthetic previous serving config\n')
        self.sha = 'a' * 40
        self.release = self.root / 'releases' / self.sha
        self.release.mkdir(parents=True)
        (self.release / 'backend/src').mkdir(parents=True)
        (self.release / 'REVISION').write_text(self.sha + '\n')
        (self.release / 'backend/src/test.js').write_text('export const synthetic = true;\n')
        self.env = self.root / 'shared/.env'
        self.env.write_text('SYNTHETIC_ONLY=true\n')
        self.current = {'revision': 'b' * 40, 'slot': 'blue', 'port': 3000, 'container': 'pwc-api-blue'}
        (self.root / 'shared/current-release.json').write_text(json.dumps(self.current))
        self.addCleanup(patch.stopall)
        patch.object(self.module, 'ROOT', self.root).start()
        # Windows does not implement Linux uid/mode semantics. Those remain enforced in production.
        patch.object(self.module, 'private_file', lambda path, **kwargs: path).start()
        self.manifest = self.root / 'manifest.json'
        files = {p.relative_to(self.release).as_posix(): self.module.digest(p)
                 for p in self.release.rglob('*') if p.is_file()}
        self.manifest.write_text(json.dumps({'revision': self.sha, 'release': files,
                                            'runtime': {'src/test.js': files['backend/src/test.js']}}))
        self.archive = self.root / 'archive.tar.gz'
        self.archive.write_bytes(b'synthetic-archive')
        self.backup = self.root / 'backup.enc'
        self.backup.write_bytes(b'Salted__synthetic-encrypted-fixture')
        self.key = self.root / 'wrapped-key'
        self.key.write_bytes(b'synthetic-wrapped-key')
        item = lambda p: {'path': str(p), 'sha256': self.module.digest(p)}
        self.proof = {'schemaVersion': 1, 'revision': self.sha,
                      'reviewedMain': {'revision': self.sha, 'base': 'main', 'ci': 'SUCCESS',
                                       'independentApproval': True, 'verifiedAt': time.time()},
                      'expectedCurrent': self.current, 'env': self.module.env_state(),
                      'archive': item(self.archive), 'manifest': item(self.manifest),
                      'backup': {**item(self.backup), 'wrappedKeyPath': str(self.key),
                                 'wrappedKeySha256': self.module.digest(self.key), 'createdAt': time.time(),
                                 'encrypted': True, 'keyRecoveryVerified': True},
                      'rehearsal': {'revision': self.sha, 'backupSha256': self.module.digest(self.backup),
                                    'wrappedKeySha256': self.module.digest(self.key), 'restored': True,
                                    'provisionedTwice': True, 'addedIndexes': [],
                                    'currentMetadataSha256': self.module.metadata_digest({}),
                                    'targetMetadataSha256': self.module.metadata_digest({})}}

    def verify(self):
        path = self.root / 'shared/release-approvals' / (self.sha + '.json')
        path.write_text(json.dumps(self.proof))
        path.chmod(0o600)
        # Only the explicit 0600 check needs mocking on Windows.
        import os
        if os.name == 'nt':
            real_stat = Path.stat
            def fake_stat(value, *args, **kwargs):
                result = real_stat(value, *args, **kwargs)
                if value == path:
                    from types import SimpleNamespace
                    return SimpleNamespace(st_mode=0o100600)
                return result
            with patch.object(Path, 'stat', fake_stat):
                return self.module.verify(self.sha)
        return self.module.verify(self.sha)

    def test_checked_prepared_release_accepts_only_bound_evidence(self):
        proof, manifest, state = self.verify()
        self.assertEqual(state, self.current)
        self.assertEqual(proof['revision'], manifest['revision'])

    def test_stale_backup_or_missing_review_blocks(self):
        self.proof['backup']['createdAt'] -= 3601
        with self.assertRaises(self.module.GateError):
            self.verify()
        self.proof['backup']['createdAt'] = time.time()
        self.proof['reviewedMain']['independentApproval'] = False
        with self.assertRaises(self.module.GateError):
            self.verify()

    def test_artifact_env_or_current_drift_blocks(self):
        self.archive.write_bytes(b'tampered')
        with self.assertRaises(self.module.GateError):
            self.verify()
        self.proof['archive']['sha256'] = self.module.digest(self.archive)
        self.env.write_text('SYNTHETIC_ONLY=changed\n')
        with self.assertRaises(self.module.GateError):
            self.verify()
        self.proof['env'] = self.module.env_state()
        self.proof['expectedCurrent'] = {**self.current, 'revision': 'c' * 40}
        with self.assertRaises(self.module.GateError):
            self.verify()

    def test_restore_and_wrapped_key_must_match_this_backup(self):
        self.proof['rehearsal']['wrappedKeySha256'] = '0' * 64
        with self.assertRaises(self.module.GateError):
            self.verify()

    def test_both_metadata_hashes_are_required_before_provisioning(self):
        for field in ['currentMetadataSha256', 'targetMetadataSha256']:
            valid = self.proof['rehearsal'].pop(field)
            with self.assertRaises(self.module.GateError):
                self.verify()
            self.proof['rehearsal'][field] = 'malformed'
            with self.assertRaises(self.module.GateError):
                self.verify()
            self.proof['rehearsal'][field] = valid

    def test_runtime_manifest_cannot_escape_or_omit_the_release_hash(self):
        data = json.loads(self.manifest.read_text())
        data['runtime'] = {'../../shared/.env': '0' * 64}
        self.manifest.write_text(json.dumps(data))
        self.proof['manifest']['sha256'] = self.module.digest(self.manifest)
        with self.assertRaises(self.module.GateError):
            self.verify()

    def test_sensitive_root_owned_file_cannot_be_world_readable(self):
        from types import SimpleNamespace
        module = load()
        parent = MagicMock()
        parent.is_symlink.return_value = False
        parent.stat.return_value = SimpleNamespace(st_uid=0, st_mode=0o040755)
        path = MagicMock()
        path.is_absolute.return_value = True
        path.is_symlink.return_value = False
        path.resolve.return_value = path
        path.parents = [parent]
        path.stat.return_value = SimpleNamespace(st_uid=0, st_mode=0o100644)
        with patch.object(module, 'ROOT', parent):
            self.assertEqual(module.private_file(path), path)
            with self.assertRaises(module.GateError):
                module.private_file(path, root_only=True)

    def test_only_explicit_additive_indexes_are_accepted(self):
        before = {'refunds': {'options': {}, 'indexes': {'_id_': {'name': '_id_', 'key': {'_id': 1}, 'v': 2}}}}
        after = copy.deepcopy(before)
        addition = {'name': 'one_refund', 'key': {'source': 1}, 'unique': True, 'v': 2,
                    'partialFilterExpression': {'source': {'$type': 'string'}}}
        after['refunds']['indexes']['one_refund'] = addition
        self.module.verify_plan(before, after, [{'collection': 'refunds', 'definition': addition}])
        with self.assertRaises(self.module.GateError):
            self.module.verify_plan(before, after, [])
        after['new_collection'] = {'options': {}, 'indexes': {}}
        with self.assertRaises(self.module.GateError):
            self.module.verify_plan(before, after, [{'collection': 'refunds', 'definition': addition}])

    def test_compound_key_order_and_existing_unique_options_are_preserved(self):
        before = {'refunds': {'options': {}, 'indexes': {'compound': {
            'name': 'compound', 'key': {'appointmentId': 1, 'state': 1}, 'unique': True, 'v': 2}}}}
        after = copy.deepcopy(before)
        after['refunds']['indexes']['compound']['key'] = {'state': 1, 'appointmentId': 1}
        self.assertNotEqual(self.module.metadata_digest(before), self.module.metadata_digest(after))
        with self.assertRaises(self.module.GateError):
            self.module.verify_plan(before, after, [])

    def test_candidate_failure_invokes_previous_release_rollback(self):
        starter = MagicMock()
        starter.main.side_effect = RuntimeError('synthetic candidate readiness failure')
        spec = MagicMock()
        with patch.object(self.module.importlib.util, 'spec_from_file_location', return_value=spec), \
             patch.object(self.module.importlib.util, 'module_from_spec', return_value=starter), \
             patch.object(self.module, 'rollback') as rollback:
            with self.assertRaises(self.module.GateError):
                self.module.activate(self.sha, self.proof, {'runtime': {}}, self.current, {})
        self.assertEqual(rollback.call_args.args[:2], (self.current, 'pwc-api-green'))
        self.assertEqual(rollback.call_args.args[2]['content'], self.web.read_bytes())

    def test_unapproved_ddl_blocks_web_switch_and_restores_previous_release(self):
        from types import SimpleNamespace
        original_run = MagicMock()
        starter = SimpleNamespace(run=original_run)
        starter.main = lambda: starter.run('python3', str(self.release / 'backend/scripts/deployment/start-web.py'), self.sha, '3001')
        spec = MagicMock()
        self.proof['rehearsal']['targetMetadataSha256'] = self.module.metadata_digest({})
        with patch.object(self.module.importlib.util, 'spec_from_file_location', return_value=spec), \
             patch.object(self.module.importlib.util, 'module_from_spec', return_value=starter), \
             patch.object(self.module, 'run'), \
             patch.object(self.module, 'metadata', return_value={'unexpected': {'options': {}, 'indexes': {}}}), \
             patch.object(self.module, 'rollback') as rollback:
            with self.assertRaises(self.module.GateError):
                self.module.activate(self.sha, self.proof, {'runtime': {}}, self.current, {})
        original_run.assert_not_called()
        self.assertEqual(rollback.call_args.args[:2], (self.current, 'pwc-api-green'))

    def test_post_switch_failure_restores_local_proxy_without_external_range_fetch(self):
        self.exercise_post_switch_failure(tls_recovers=True)

    def test_shared_tls_failure_still_restores_proxy_state_link_and_stops_candidate(self):
        self.exercise_post_switch_failure(tls_recovers=False)

    def exercise_post_switch_failure(self, tls_recovers):
        from types import SimpleNamespace
        import subprocess
        previous_config = self.web.read_bytes()
        calls = []
        tls_attempts = 0
        def run(*args, **kwargs):
            nonlocal tls_attempts
            calls.append(args)
            if args[-1] == 'https://pawworldvn.shop/ready':
                tls_attempts += 1
                return subprocess.CompletedProcess(args, 0, stdout='200' if tls_recovers and tls_attempts > 1 else '503')
            return subprocess.CompletedProcess(args, 0, stdout='')
        starter = SimpleNamespace(run=MagicMock())
        def switch():
            starter.run('python3', str(self.release / 'backend/scripts/deployment/start-web.py'), self.sha, '3001')
            self.web.write_bytes(b'synthetic broken candidate config\n')
            (self.root / 'shared/current-release.json').write_text(json.dumps({
                'revision': self.sha, 'slot': 'green', 'port': 3001, 'container': 'pwc-api-green'}))
        starter.main = switch
        spec = MagicMock()
        self.proof['rehearsal']['targetMetadataSha256'] = self.module.metadata_digest({})
        with patch.object(self.module.importlib.util, 'spec_from_file_location', return_value=spec), \
             patch.object(self.module.importlib.util, 'module_from_spec', return_value=starter), \
             patch.object(self.module, 'run', side_effect=run), \
             patch.object(self.module, 'metadata', return_value={}), \
             patch.object(self.module.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0)) as cleanup, \
             patch.object(Path, 'symlink_to', autospec=True,
                          side_effect=lambda path, target, **kw: path.write_text(str(target))):
            with self.assertRaises(self.module.GateError):
                self.module.activate(self.sha, self.proof, {'runtime': {}}, self.current, {})
        self.assertEqual(self.web.read_bytes(), previous_config)
        self.assertEqual(json.loads((self.root / 'shared/current-release.json').read_text()), self.current)
        self.assertEqual((self.root / 'current').read_text(), str(self.root / 'releases' / self.current['revision']))
        self.assertIn(('docker', 'start', 'pwc-api-blue'), calls)
        self.assertIn(('docker', 'exec', 'pwc-web', 'caddy', 'reload', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'), calls)
        self.assertFalse(any(call[0] == 'python3' for call in calls))
        cleanup.assert_called_once()


if __name__ == '__main__':
    unittest.main()
