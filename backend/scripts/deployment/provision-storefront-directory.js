import { loadConfig } from '../../src/config/environment.js';
import { connectDatabase } from '../../src/config/database.js';
import { storefrontDirectoryModel } from '../../src/models/storefront-directory.model.js';

const apply = process.argv.includes('--apply');
let connection;
try {
  const config = loadConfig();
  if (apply && process.env.CONFIRMED_STOREFRONT_DATABASE !== config.database) {
    throw new Error('Explicit target database confirmation required');
  }
  connection = await connectDatabase(config);
  const model = storefrontDirectoryModel(connection);
  const name = model.collection.name;
  const inspect = async () => {
    const [collection] = await connection.db.listCollections({ name }).toArray();
    if (!collection) return false;
    const indexes = await model.collection.listIndexes().toArray();
    if (collection.type !== 'collection' || Object.keys(collection.options).length
      || indexes.length !== 1 || indexes[0].name !== '_id_' || JSON.stringify(indexes[0].key) !== '{"_id":1}') {
      throw new Error('Unexpected storefront directory collection metadata');
    }
    return true;
  };
  const initial = await inspect();
  if (apply && !initial) await model.createCollection();
  const current = apply ? await inspect() : initial;
  if (apply && !current) throw new Error('Storefront directory was not provisioned');
  console.log(JSON.stringify({ state: apply ? 'APPLIED' : 'DRY_RUN', collection: name, exists: current, created: !initial && current }));
} catch {
  console.error('Storefront directory provisioning failed; private details omitted');
  process.exitCode = 1;
} finally {
  await connection?.close();
}
