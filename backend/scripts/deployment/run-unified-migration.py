#!/usr/bin/env python3
"""Run a signed Unified Production Migration batch (batch-3..batch-9) through an existing Admin session."""
import fcntl
import getpass
import hashlib
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

ROOT = Path('/opt/pawworldcare')
SHARED = ROOT / 'shared'
APPROVALS = SHARED / 'unified-migration'
MAX_MANIFEST_BYTES = 24 * 1024 * 1024


def require(condition, code):
    if not condition:
        raise RuntimeError(code)


def parse_utc_iso(value):
    text = value[:-1] + '+00:00' if isinstance(value, str) and value.endswith('Z') else value
    parsed = datetime.fromisoformat(text)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def root_file(path, limit, private=False):
    require(ROOT in path.parents and path.resolve(strict=True) == path, 'INVALID_FILE_PATH')
    for directory in path.parents:
        info = directory.stat()
        require(info.st_uid == 0 and not info.st_mode & 0o022, 'UNTRUSTED_DIRECTORY')
        if directory == ROOT:
            break
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        mask = 0o077 if private else 0o022
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & mask, 'UNTRUSTED_FILE')
        data = stream.read(limit + 1)
        require(len(data) <= limit, 'FILE_TOO_LARGE')
        return data


def run(batch_id, mode):
    require(re.fullmatch(r'batch-[3-9]', batch_id), 'INVALID_BATCH')
    state = json.loads(root_file(SHARED / 'current-release.json', 4096))
    revision = state['revision']
    require(re.fullmatch('[a-f0-9]{40}', revision), 'INVALID_REVISION')
    release = ROOT / 'releases' / revision
    require((ROOT / 'current').resolve(strict=True) == release, 'ACTIVE_RELEASE_MISMATCH')
    require(Path(__file__).resolve() == release / 'backend/scripts/deployment/run-unified-migration.py', 'ENTRYPOINT_REVISION_MISMATCH')
    require(root_file(release / 'REVISION', 128).decode().strip() == revision, 'ACTIVE_REVISION_MISMATCH')
    slot, image = state['slot'], 'pawworldcare-backend:' + revision
    require(slot in ('blue', 'green') and state['image'] == image and state['readiness'] == 'PASS', 'INVALID_ACTIVE_SLOT')
    container = 'pwc-api-' + slot
    require(state['container'] == container, 'INVALID_CONTAINER')
    inspected = json.loads(subprocess.check_output(
        ['docker', 'inspect', '--type', 'container', '--format', '{{json .}}', container], timeout=5))
    require(inspected['State']['Running'] and inspected['Config']['Image'] == image, 'RUNNING_REVISION_MISMATCH')
    pinned = subprocess.check_output(['docker', 'image', 'inspect', '--format', '{{.Id}}', image], timeout=5).decode().strip()
    require(inspected['Image'] == pinned and re.fullmatch('[a-f0-9]{64}', inspected['Id']), 'RUNNING_IMAGE_MISMATCH')

    batch_dir = APPROVALS / batch_id
    manifest = json.loads(root_file(batch_dir / 'manifest.json', MAX_MANIFEST_BYTES))
    fields = {}
    if mode != 'plan':
        envelope = json.loads(root_file(batch_dir / (mode + '.json'), 4096, private=True))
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
            'ownerPublicKey': root_file(APPROVALS / 'owner-ed25519.pem', 1024).decode(),
            'approval': envelope['approval'],
            'signature': envelope['signature'],
            'verifiedBackupSha256': backup_record['archiveSha256'],
        }
    session_token = getpass.getpass('Current Paw World Care ADMIN session token: ')
    request = {'revision': revision, 'mode': mode, 'manifest': manifest, 'sessionToken': session_token, **fields}
    result = subprocess.run(
        ['docker', 'exec', '-i', inspected['Id'], '/usr/bin/timeout', '--kill-after=5s',
         '120s', 'node', 'scripts/deployment/run-unified-migration.js'],
        input=json.dumps(request).encode(),
        capture_output=True,
        timeout=150,
        check=False,
    )
    output = (result.stdout if result.returncode == 0 else result.stderr).decode().strip()
    if result.returncode:
        require(re.fullmatch('[A-Z][A-Z0-9_]{2,60}', output), 'UNIFIED_MIGRATION_FAILED')
        raise RuntimeError(output)
    print(json.dumps(json.loads(output)))


if __name__ == '__main__':
    try:
        require(os.geteuid() == 0 and sys.stdin.isatty(), 'ROOT_INTERACTIVE_REQUIRED')
        require(len(sys.argv) == 3 and re.fullmatch(r'batch-[3-9]', sys.argv[1])
                and sys.argv[2] in ('plan', 'apply', 'rollback'), 'INVALID_ARGS')
        root_file(SHARED / 'deploy.lock', 32, private=True)
        with (SHARED / 'deploy.lock').open('rb') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            run(sys.argv[1], sys.argv[2])
    except (OSError, RuntimeError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        code = str(error) if re.fullmatch('[A-Z][A-Z0-9_]{2,60}', str(error)) else 'UNIFIED_MIGRATION_GATE_FAILED'
        print(code, file=sys.stderr)
        sys.exit(1)
