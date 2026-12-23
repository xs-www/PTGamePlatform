import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { checkManifestSemantics, inspectEntries } from './index.mjs';

const schema = JSON.parse(readFileSync(new URL('../manifest.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
export const validateManifest = ajv.compile(schema);

export function preflightRelease(manifest, entries, options = {}) {
  if (!validateManifest(manifest)) {
    const error = new Error('INVALID_MANIFEST');
    error.details = validateManifest.errors?.map(({ instancePath, keyword, message }) => ({ instancePath, keyword, message }));
    throw error;
  }
  const inventory = inspectEntries(entries, options.limits);
  checkManifestSemantics(manifest, inventory.files, options);
  return inventory;
}
