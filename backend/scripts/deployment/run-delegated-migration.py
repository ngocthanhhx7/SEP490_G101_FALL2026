#!/usr/bin/env python3
"""Non-interactive delegated execution entrypoint for Unified Production Migration (batch-3..9)."""
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time

try:
    import fcntl
except ImportError:
    fcntl = None

ROOT = Path('/opt/pawworldcare')
SHARED = ROOT / 'shared'
APPROVALS = SHARED / 'unified-migration'
DELEGATED = SHARED / 'delegated-execution'
MAX_MANIFEST_BYTES = 24 * 1024 * 1024
GRANT_ID_RE = re.compile(r'[a-z0-9][a-z0-9-]{5,63}')


def require(condition, code):
    if not condition:
        raise RuntimeError(code)


def parse_utc_iso(value):
    text = value[:-1] + '+00:00' if isinstance(value, str) and value.endswith('Z') else value
    parsed = datetime.fromisoformat(text)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def root_file(path, limit, private=False):
    require(not path.is_symlink() and ROOT in path.parents and path.resolve(strict=True) == path, 'INVALID_FILE_PATH')
    for directory in path.parents:
        require(not directory.is_symlink(), 'INVALID_FILE_PATH')
        info = directory.stat()
        require(info.st_uid == 0 and not info.st_mode & 0o022, 'UNTRUSTED_DIRECTORY')
        if directory == ROOT:
            break
    open_flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    fd = os.open(path, open_flags)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        mask = 0o077 if private else 0o022
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & mask, 'UNTRUSTED_FILE')
        data = stream.read(limit + 1)
        require(len(data) <= limit, 'FILE_TOO_LARGE')
        return data


def active_container():
    state = json.loads(root_file(SHARED / 'current-release.json', 4096))
    revision = state['revision']
    require(re.fullmatch('[a-f0-9]{40}', revision), 'INVALID_REVISION')
    release = ROOT / 'releases' / revision
    require((ROOT / 'current').resolve(strict=True) == release, 'ACTIVE_RELEASE_MISMATCH')
    require(Path(__file__).resolve() == release / 'backend/scripts/deployment/run-delegated-migration.py',
            'ENTRYPOINT_REVISION_MISMATCH')
    require(root_file(release / 'REVISION', 128).decode().strip() == revision, 'ACTIVE_REVISION_MISMATCH')
    slot, image = state['slot'], 'pawworldcare-backend:' + revision
    require(slot in ('blue', 'green') and state['image'] == image and state['readiness'] == 'PASS',
            'INVALID_ACTIVE_SLOT')
    container = 'pwc-api-' + slot
    require(state['container'] == container, 'INVALID_CONTAINER')
    inspected = json.loads(subprocess.check_output(
        ['docker', 'inspect', '--type', 'container', '--format', '{{json .}}', container], timeout=5))
    require(inspected['State']['Running'] and inspected['Config']['Image'] == image, 'RUNNING_REVISION_MISMATCH')
    pinned = subprocess.check_output(
        ['docker', 'image', 'inspect', '--format', '{{.Id}}', image], timeout=5).decode().strip()
    require(inspected['Image'] == pinned and re.fullmatch('[a-f0-9]{64}', inspected['Id']), 'RUNNING_IMAGE_MISMATCH')
    return revision, inspected['Id']


def revoke_grant(grant_id):
    require(GRANT_ID_RE.fullmatch(grant_id), 'INVALID_GRANT_ID')
    grant_path = DELEGATED / 'grants' / (grant_id + '.json')
    grant = json.loads(root_file(grant_path, 8192, private=True))
    require(grant.get('grantId') == grant_id, 'DELEGATED_GRANT_INVALID')
    if grant.get('status') != 'REVOKED' or grant.get('revokedAt') is None:
        grant['status'] = 'REVOKED'
        grant['revokedAt'] = int(time.time() * 1000)
        payload = (json.dumps(grant, indent=2) + '\n').encode('utf-8')
        tmp_path = grant_path.with_name(f'.{grant_id}.tmp.{os.getpid()}')
        fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, 'O_NOFOLLOW', 0), 0o600)
        try:
            try:
                if hasattr(os, 'fchown') and hasattr(os, 'geteuid') and os.geteuid() == 0:
                    os.fchown(fd, 0, 0)
                if hasattr(os, 'fchmod'):
                    os.fchmod(fd, 0o600)
                os.write(fd, payload)
                os.fsync(fd)
            finally:
                os.close(fd)
            os.replace(tmp_path, grant_path)
        except BaseException:
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            raise
    out = {'state': 'REVOKED', 'grantId': grant_id, 'revokedAt': grant['revokedAt']}
    print(json.dumps(out))
    return out


def run(grant_id, batch_id, mode):
    require(GRANT_ID_RE.fullmatch(grant_id), 'INVALID_GRANT_ID')
    require(re.fullmatch(r'batch-[3-9]', batch_id), 'INVALID_BATCH')
    require(mode in ('plan', 'apply', 'rollback'), 'INVALID_MODE')
    revision, container_id = active_container()

    grant = json.loads(root_file(DELEGATED / 'grants' / (grant_id + '.json'), 8192, private=True))
    require(grant.get('grantId') == grant_id, 'DELEGATED_GRANT_INVALID')
    require(grant.get('status') != 'REVOKED' and grant.get('revokedAt') is None, 'DELEGATED_GRANT_REVOKED')
    delegated_public_key = root_file(DELEGATED / 'grants' / (grant_id + '.pub.pem'), 2048).decode()
    manifest = json.loads(root_file(APPROVALS / batch_id / 'manifest.json', MAX_MANIFEST_BYTES))

    fields = {}
    if mode != 'plan':
        envelope = json.loads(root_file(DELEGATED / 'batches' / batch_id / (mode + '.json'), 4096, private=True))
        backup_record = json.loads(root_file(APPROVALS / 'verified-backup.json', 4096, private=True))
        require(
            backup_record['archiveSha256'] == envelope['approval']['backupSha256']
            and backup_record['sourceRevision'] == revision
            and backup_record['database'] == 'paw_world_care'
            and re.fullmatch('[a-f0-9]{64}', backup_record['encryptedSha256']),
            'VERIFIED_BACKUP_MISMATCH',
        )
        backup_name = backup_record['encryptedFile']
        require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}\.enc', backup_name), 'INVALID_BACKUP_PATH')
        encrypted = root_file(APPROVALS / backup_name, 64 * 1024 * 1024, private=True)
        require(hashlib.sha256(encrypted).hexdigest() == backup_record['encryptedSha256'], 'ENCRYPTED_BACKUP_MISMATCH')
        stamp = parse_utc_iso(backup_record['verifiedAt'])
        age = (datetime.now(timezone.utc) - stamp).total_seconds()
        require(0 <= age < 3600, 'VERIFIED_BACKUP_STALE')
        fields = {
            'approval': envelope['approval'],
            'signature': envelope['signature'],
            'verifiedBackupSha256': backup_record['archiveSha256'],
        }

    request = {
        'revision': revision,
        'mode': mode,
        'grant': grant,
        'delegatedPublicKey': delegated_public_key,
        'manifest': manifest,
        **fields,
    }
    result = subprocess.run(
        ['docker', 'exec', '-i', container_id, '/usr/bin/timeout', '--kill-after=5s',
         '120s', 'node', 'scripts/deployment/run-delegated-migration.js'],
        input=json.dumps(request).encode(),
        capture_output=True,
        timeout=150,
        check=False,
    )
    output = (result.stdout if result.returncode == 0 else result.stderr).decode().strip()
    if result.returncode:
        require(re.fullmatch('[A-Z][A-Z0-9_]{2,60}', output), 'DELEGATED_MIGRATION_FAILED')
        raise RuntimeError(output)
    parsed = json.loads(output)
    print(json.dumps(parsed))
    return parsed


def main(argv):
    require(hasattr(os, 'geteuid') and os.geteuid() == 0, 'ROOT_REQUIRED')
    require(fcntl is not None, 'POSIX_LOCK_REQUIRED')
    root_file(SHARED / 'deploy.lock', 32, private=True)
    with (SHARED / 'deploy.lock').open('rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if len(argv) == 3 and argv[1] == '--revoke':
            return revoke_grant(argv[2])
        require(len(argv) == 4 and GRANT_ID_RE.fullmatch(argv[1])
                and re.fullmatch(r'batch-[3-9]', argv[2])
                and argv[3] in ('plan', 'apply', 'rollback'), 'INVALID_ARGS')
        return run(argv[1], argv[2], argv[3])


if __name__ == '__main__':
    try:
        main(sys.argv)
    except (OSError, RuntimeError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        code = str(error) if re.fullmatch('[A-Z][A-Z0-9_]{2,60}', str(error)) else 'DELEGATED_MIGRATION_GATE_FAILED'
        print(code, file=sys.stderr)
        sys.exit(1)
