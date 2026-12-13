import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';

// In-memory MongoDB for services that only exist as transactions and aggregations.
// Never connects to a configured database: the URI comes from the in-memory server.
export async function startMemoryMongo(dbName) {
  const replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
  const connection = await mongoose.createConnection(replica.getUri(), { dbName }).asPromise();
  return {
    connection,
    col: name => connection.db.collection(name),
    async ready() { for (const model of Object.values(connection.models)) { await model.createCollection(); await model.createIndexes(); } },
    async clear() { for (const { name } of await connection.db.listCollections({}, { nameOnly: true }).toArray()) await connection.db.collection(name).deleteMany({}); },
    async stop() { await connection.close(); await replica.stop(); }
  };
}
