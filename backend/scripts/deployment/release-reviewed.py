#!/usr/bin/env python3
"""Verify root-owned release evidence and reuse the existing blue/green activator.

This is an operator attestation consumer, not a GitHub reviewer or backup tool.
It never edits .env, runs arbitrary hooks, or reverses database changes.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time

ROOT = Path('/opt/pawworldcare')
MAX_AGE = 3600
METADATA_JS = """
import mongoose from 'mongoose'; import {loadConfig} from './src/config/environment.js';
const cfg=loadConfig(); const c=await mongoose.createConnection(cfg.mongoUri,{dbName:cfg.database,autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:5000}).asPromise();
try {const result={};for(const row of await c.db.listCollections({type:'collection'}).toArray()){
 const indexes=await c.db.collection(row.name).listIndexes().toArray();
 result[row.name]={options:row.options,indexes:Object.fromEntries(indexes.map(x=>[x.name,x]))};
} console.log(JSON.stringify(result));} finally {await c.close();}
"""


class GateError(RuntimeError):
    """Contains only fixed, non-secret operator messages."""


def require(condition, message):
    if not condition:
        raise GateError(message)


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def metadata_digest(value):
    normalized = {name: {'options': row['options'], 'indexes': {
        index: index_definition(definition) for index, definition in row['indexes'].items()
    }} for name, row in value.items()}
    return hashlib.sha256(json.dumps(normalized, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def index_definition(value):
    # Compound key order is semantic; JSON sort_keys must not erase it.
    return {**value, 'key': list(value['key'].items())}


def private_file(path, root_only=False):
    require(path.is_absolute() and not path.is_symlink(), 'Expected an absolute regular evidence path')
    require(path.resolve(strict=True) == path and ROOT in path.parents, 'Evidence must stay inside the installation root')
    for parent in path.parents:
        info = parent.stat()
        require(not parent.is_symlink() and info.st_uid == 0 and not info.st_mode & 0o022,
                'Evidence directories must be root-owned and not group/world writable')
        if parent == ROOT:
            break
    info = path.stat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
            'Evidence must be root-owned and not group/world writable')
    require(not root_only or not info.st_mode & 0o077, 'Sensitive evidence must be private (0600)')
    return path


def checked_file(item, path_key='path', hash_key='sha256'):
    path = private_file(Path(item[path_key]))
    require(re.fullmatch('[a-f0-9]{64}', item[hash_key]) is not None, 'Invalid evidence checksum')
    require(digest(path) == item[hash_key], 'Evidence checksum mismatch')
    return path


def env_state():
    path = private_file(ROOT / 'shared/.env', root_only=True)
    info = path.stat()
    return {'sha256': digest(path), 'stamp': f'{info.st_ino}:{info.st_mtime_ns}:{info.st_size}'}


def current_state():
    return json.loads(private_file(ROOT / 'shared/current-release.json').read_text())


def verify_plan(before, after, additions):
    require(set(before) == set(after), 'Collection changes require a separate reviewed migration')
    found = []
    for name, previous in before.items():
        actual = after[name]
        require(actual['options'] == previous['options'], 'Collection options changed')
        for index, definition in previous['indexes'].items():
            require(index in actual['indexes'] and index_definition(actual['indexes'][index]) == index_definition(definition),
                    'Existing index changed or disappeared')
        found.extend({'collection': name, 'definition': definition}
                     for index, definition in actual['indexes'].items() if index not in previous['indexes'])
    normalize = lambda rows: sorted(json.dumps({'collection': row['collection'],
        'definition': index_definition(row['definition'])}, sort_keys=True) for row in rows)
    require(normalize(found) == normalize(additions), 'Index additions differ from the reviewed restore plan')


def verify(revision):
    proof_path = private_file(ROOT / 'shared/release-approvals' / (revision + '.json'))
    require(not proof_path.stat().st_mode & 0o077, 'Approval evidence must be private (0600)')
    proof = json.loads(proof_path.read_text())
    require(proof['schemaVersion'] == 1 and proof['revision'] == revision, 'Approval revision mismatch')
    reviewed = proof['reviewedMain']
    require(reviewed['revision'] == revision and reviewed['base'] == 'main'
            and reviewed['ci'] == 'SUCCESS' and reviewed['independentApproval'] is True,
            'A reviewed main SHA and successful CI are required')
    for timestamp in [reviewed['verifiedAt'], proof['backup']['createdAt']]:
        require(isinstance(timestamp, (int, float)) and 0 <= time.time() - timestamp <= MAX_AGE,
                'Review/backup evidence is stale or future dated')
    state = current_state()
    require(all(state.get(key) == proof['expectedCurrent'].get(key)
                for key in ['revision', 'slot', 'port', 'container']), 'Serving release changed since preparation')
    require(state['slot'] in ['blue', 'green'] and state['container'] == 'pwc-api-' + state['slot']
            and state['port'] == (3000 if state['slot'] == 'blue' else 3001)
            and re.fullmatch('[a-f0-9]{40}', state['revision']) is not None, 'Invalid serving slot metadata')
    require(env_state() == proof['env'], 'Production environment changed since preparation')
    checked_file(proof['archive'])
    manifest = json.loads(checked_file(proof['manifest']).read_text())
    require(manifest['revision'] == revision, 'Artifact manifest revision mismatch')
    release = ROOT / 'releases' / revision
    require(not release.is_symlink() and release.is_dir(), 'Prepared release directory required')
    require((release / 'REVISION').read_text().strip() == revision, 'Release revision mismatch')
    expected = manifest['release']
    require(expected and manifest['runtime'], 'Nonempty artifact and runtime manifests required')
    for name, value in manifest['runtime'].items():
        require(re.fullmatch('[A-Za-z0-9_./-]+', name) is not None and not Path(name).is_absolute()
                and '..' not in Path(name).parts and re.fullmatch('[a-f0-9]{64}', value) is not None
                and expected.get('backend/' + name) == value, 'Runtime checksums must match the artifact manifest')
    actual = set()
    for path in release.rglob('*'):
        require(not path.is_symlink(), 'Symlinks are forbidden in release artifacts')
        if path.is_file():
            name = path.relative_to(release).as_posix()
            require(not any(part.startswith('.env') or part in ['node_modules', '.git', '.codex']
                            for part in Path(name).parts), 'Private/generated content in release artifact')
            require(name in expected and digest(private_file(path)) == expected[name], 'Release file mismatch')
            actual.add(name)
    require(actual == set(expected), 'Artifact file list mismatch')
    backup = proof['backup']
    encrypted = checked_file(backup)
    require(0 <= time.time() - encrypted.stat().st_mtime <= MAX_AGE, 'Backup file is stale or future dated')
    checked_file(backup, 'wrappedKeyPath', 'wrappedKeySha256')
    with encrypted.open('rb') as source:
        require(source.read(8) == b'Salted__', 'Expected encrypted OpenSSL backup format')
    require(backup['encrypted'] is True and backup['keyRecoveryVerified'] is True,
            'Encrypted backup and recovered-key proof required')
    trial = proof['rehearsal']
    require(trial['revision'] == revision and trial['backupSha256'] == backup['sha256']
            and trial['wrappedKeySha256'] == backup['wrappedKeySha256']
            and trial['restored'] is True and trial['provisionedTwice'] is True,
            'SHA-bound restore, key recovery and repeated provision rehearsal required')
    require(isinstance(trial['addedIndexes'], list), 'Explicit additive index plan required')
    for field in ['currentMetadataSha256', 'targetMetadataSha256']:
        require(isinstance(trial.get(field), str) and re.fullmatch('[a-f0-9]{64}', trial[field]) is not None,
                'Both rehearsal metadata checksums are required before provisioning')
    require(all(isinstance(row, dict) and isinstance(row.get('collection'), str)
                and isinstance(row.get('definition'), dict) and isinstance(row['definition'].get('name'), str)
                and isinstance(row['definition'].get('key'), dict) and row['definition']['key']
                for row in trial['addedIndexes']), 'Malformed additive index plan')
    return proof, manifest, state


def run(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, timeout=90, **kwargs)


def metadata(container):
    result = run('docker', 'exec', '-i', '-w', '/app', container, 'node', '--input-type=module', input=METADATA_JS)
    return json.loads(result.stdout)


def rollback(previous, candidate, web_snapshot):
    run('docker', 'start', previous['container'])
    for attempt in range(30):
        try:
            run('curl', '--fail', '--silent', '--show-error', '--max-time', '3', '-o', '/dev/null',
                'http://127.0.0.1:' + str(previous['port']) + '/ready')
            break
        except subprocess.SubprocessError:
            time.sleep(2)
    else:
        raise GateError('Rollback slot readiness failed; manual recovery required')
    # Restore the actual serving config; start-web.py would refetch Cloudflare
    # ranges and can fail during the same external outage that caused cutover failure.
    config = ROOT / 'web/Caddyfile'
    restore = ROOT / 'web/Caddyfile.guard-rollback'
    with restore.open('xb') as output:
        output.write(web_snapshot['content'])
        output.flush()
        os.fsync(output.fileno())
    restore.chmod(web_snapshot['mode'])
    restore.replace(config)
    run('docker', 'start', 'pwc-web')
    run('docker', 'exec', 'pwc-web', 'caddy', 'reload', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile')
    target = ROOT / 'current-guard-rollback'
    require(not target.exists() and not target.is_symlink(), 'Rollback link already exists')
    target.symlink_to(ROOT / 'releases' / previous['revision'], target_is_directory=True)
    target.replace(ROOT / 'current')
    state_next = ROOT / 'shared/current-release.guard-next'
    state_next.write_text(json.dumps(previous) + '\n')
    state_next.chmod(0o600)
    state_next.replace(ROOT / 'shared/current-release.json')
    # A failed build/readiness can leave no candidate. The previous slot is already restored.
    subprocess.run(['docker', 'stop', '-t', '20', candidate], text=True, capture_output=True, timeout=30)
    result = run('curl', '--resolve', 'pawworldvn.shop:443:127.0.0.1', '--fail', '--silent', '--show-error',
                 '--max-time', '15', '-o', '/dev/null', '-w', '%{http_code}', 'https://pawworldvn.shop/ready')
    require(result.stdout == '200', 'Previous slot and metadata restored; origin TLS needs manual recovery')


def activate(revision, proof, manifest, previous, before):
    release = ROOT / 'releases' / revision
    web = private_file(ROOT / 'web/Caddyfile')
    web_snapshot = {'content': web.read_bytes(), 'mode': stat.S_IMODE(web.stat().st_mode)}
    starter = release / 'backend/scripts/deployment/activate-release.py'
    spec = importlib.util.spec_from_file_location('reviewed_activator', starter)
    module = importlib.util.module_from_spec(spec)
    prior_bytecode = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = prior_bytecode
    original_run = module.run
    cutover_verified = False
    candidate = 'pwc-api-green' if previous['slot'] == 'blue' else 'pwc-api-blue'
    checksums = ''.join(value + '  ' + name + '\n' for name, value in manifest['runtime'].items())

    def guarded(*args, **kwargs):
        nonlocal cutover_verified
        if args[:2] == ('python3', str(release / 'backend/scripts/deployment/start-web.py')) and args[2] == revision:
            run('docker', 'exec', '-i', '-w', '/app', candidate, 'sha256sum', '--quiet', '-c', '-', input=checksums)
            after = metadata(candidate)
            verify_plan(before, after, proof['rehearsal']['addedIndexes'])
            require(metadata_digest(after) == proof['rehearsal']['targetMetadataSha256'], 'Live DDL differs from restore rehearsal')
            require(env_state() == proof['env'], 'Environment changed before cutover')
            cutover_verified = True
        return original_run(*args, **kwargs)

    module.run = guarded
    sys.argv = [str(starter), revision]
    try:
        # main() reuses the activator without reacquiring the deploy.lock already held here.
        module.main()
        require(cutover_verified, 'Activator cutover interface changed; update the wrapper before release')
        require(current_state()['revision'] == revision, 'Activated state mismatch')
        require(env_state() == proof['env'], 'Environment changed during activation')
        require(metadata_digest(metadata(candidate)) == proof['rehearsal']['targetMetadataSha256'], 'Post-activation DDL drift')
        result = run('curl', '--resolve', 'pawworldvn.shop:443:127.0.0.1', '--fail', '--silent', '--show-error',
                     '--max-time', '15', '-o', '/dev/null', '-w', '%{http_code}', 'https://pawworldvn.shop/ready')
        require(result.stdout == '200', 'Origin TLS readiness failed')
    except BaseException:
        rollback(previous, candidate, web_snapshot)
        raise GateError('Activation failed; previous release restored, additive database changes retained') from None


def main():
    require(os.geteuid() == 0, 'Run using sudo')
    require(len(sys.argv) == 3 and sys.argv[1] in ['--check', '--activate']
            and re.fullmatch('[a-f0-9]{40}', sys.argv[2]) is not None,
            'Usage: release-reviewed.sh --check|--activate FULL_REVIEWED_MAIN_SHA')
    mode, revision = sys.argv[1:]
    import fcntl
    with (ROOT / 'shared/deploy.lock').open('a') as lock:
        os.chmod(ROOT / 'shared/deploy.lock', 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Revalidate state/env/proofs only after the shared mutation lock is held.
        proof, manifest, previous = verify(revision)
        before = metadata(previous['container'])
        require(metadata_digest(before) == proof['rehearsal']['currentMetadataSha256'], 'Live metadata changed since rehearsal')
        if mode == '--activate':
            activate(revision, proof, manifest, previous, before)
        print('RELEASE_CHECKED' if mode == '--check' else 'RELEASE_ACTIVATED', revision)


if __name__ == '__main__':
    try:
        main()
    except GateError as error:
        raise SystemExit(str(error)) from None
    except Exception:
        # Subprocess output and evidence content can include operational secrets.
        raise SystemExit('Release gate failed; keep private operator evidence and inspect the failing gate locally') from None
