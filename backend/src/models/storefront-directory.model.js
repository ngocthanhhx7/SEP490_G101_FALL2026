import { Schema } from 'mongoose';
import { BRANCH_FIELDS, CONTACT_FIELDS, MAX_BRANCHES } from '../constants/storefront-support.js';

const options = { _id: false, strict: 'throw' };
const contacts = new Schema(Object.fromEntries(Object.entries(CONTACT_FIELDS)
  .map(([key, { max }]) => [key, { type: String, maxlength: max }])), options);
const branch = new Schema(Object.fromEntries(Object.entries(BRANCH_FIELDS)
  .map(([key, maxlength]) => [key, { type: String, maxlength, required: key === 'name' || key === 'address' }])), options);
const schema = new Schema({
  _id: { type: String, enum: ['public'] },
  version: { type: Number, min: 1, validate: Number.isSafeInteger, required: true },
  contacts: { type: contacts, required: true },
  branches: { type: [branch], validate: value => value.length <= MAX_BRANCHES },
  updatedBy: { type: Schema.Types.ObjectId, required: true },
  updatedAt: { type: Date, required: true }
}, { collection: 'storefrontdirectories', autoCreate: false, autoIndex: false,
  bufferCommands: false, strict: 'throw', versionKey: false });

export function storefrontDirectoryModel(connection) {
  return connection.models.StorefrontDirectory ?? connection.model('StorefrontDirectory', schema);
}
