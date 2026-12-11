import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config/environment.js';
import { connectDatabase } from '../src/config/database.js';
import { provisionServicePhotos } from '../src/services/service-photo-provision.service.js';

const here = dirname(fileURLToPath(import.meta.url));
const assetDir = resolve(here, '../../frontend/public/assets/services/brand-media');
const manifestPath = resolve(assetDir, 'manifest.json');

if (!existsSync(manifestPath)) {
  console.error('Missing brand media manifest at frontend/public/assets/services/brand-media/manifest.json');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

if (!process.argv.includes('--apply')) {
  const services = Object.entries(manifest.services ?? {}).map(([code, items]) => ({
    code,
    count: items.length,
    roles: items.map((item) => item.role),
    filesExist: items.every((item) => existsSync(resolve(assetDir, item.file)))
  }));
  const uniqueFiles = [...new Set(Object.values(manifest.services ?? {}).flat().map((item) => item.file))];
  const totalBytes = uniqueFiles.reduce((sum, file) => {
    const full = resolve(assetDir, file);
    return sum + (existsSync(full) ? statSync(full).size : 0);
  }, 0);
  console.log(JSON.stringify({ state: 'DRY_RUN', servicesCount: services.length, uniqueFiles: uniqueFiles.length, totalBytes, services }, null, 2));
} else {
  let connection;
  try {
    const config = loadConfig();
    connection = await connectDatabase(config);
    const result = await provisionServicePhotos({ connection, assetDir, manifest });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('Service photo provisioning failed:', error?.code || error?.name || 'UNKNOWN_ERROR');
    process.exitCode = 1;
  } finally {
    await connection?.close();
  }
}
