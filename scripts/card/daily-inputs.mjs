import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { origins, resolveData, sha256 } from './dados.mjs';

const maxBytes = 2_000_000;
const receiptLimit = 64_000;
export const sourceNames = ['solar', 'geomagnetica'];
const utf8 = new TextDecoder('utf-8', { fatal: true });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function absolute(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const calendar = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  const millis = Date.parse(value);
  if (!Number.isFinite(millis) || !Number.isFinite(calendar.valueOf()) || calendar.toISOString().slice(0, 10) !== value.slice(0, 10)) return null;
  return new Date(millis).toISOString();
}

async function readBounded(path, limit) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 1 || info.size > limit) throw new Error('invalid_file_size');
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error('invalid_file_size');
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}

const parseJson = bytes => JSON.parse(utf8.decode(bytes));

export function observationIdentity(source, observation) {
  const { value, observedAt } = observation;
  if (value === null || !observedAt) return null;
  const fields = source === 'solar'
    ? { product: 'GOES XRS', unit: 'W/m²', band: '0.1-0.8nm', value, flux: observation.flux, satellite: observation.satellite, observedAt }
    : { product: 'Kp', unit: 'dimensionless', value, observedAt };
  return sha256(JSON.stringify(fields));
}

/** Inspect previously collected NOAA responses without fetching or changing files. */
export async function inspectNoaaSamples(directory, asOf) {
  const cutoff = absolute(asOf);
  if (!cutoff) throw new Error('A hora de referência NOAA deve ter fuso explícito.');
  const issues = [];
  const issue = (source, code, blocking) => issues.push({ source, code, blocking });
  const samples = {};
  const sources = Object.fromEntries(sourceNames.map(source => [source, {
    url: origins[`${source}.json`], status: null, fetchedAt: null, sha256: null, state: 'unavailable', observedAt: null,
  }]));
  let receipts;
  try {
    receipts = parseJson(await readBounded(join(directory, 'coleta.json'), receiptLimit));
    if (!Array.isArray(receipts) || receipts.some(receipt => !object(receipt) || typeof receipt.file !== 'string')) {
      throw new Error('invalid_manifest');
    }
  } catch {
    issue('noaa', 'invalid_receipt_manifest', true);
  }

  async function inspect(source) {
    const record = sources[source];
    const file = `${source}.json`;
    const entries = receipts.filter(receipt => receipt.file === file);
    const invalid = code => {
      record.state = 'invalid';
      issue(source, code, true);
    };
    if (entries.length === 0) return issue(source, 'receipt_missing', false);
    if (entries.length !== 1) return invalid('duplicate_receipt');
    const entry = entries[0];
    if (entry.url !== record.url) return invalid('invalid_source_url');
    if (entry.status !== null && (!Number.isInteger(entry.status) || entry.status < 100 || entry.status > 599)) {
      return invalid('invalid_receipt_status');
    }
    record.status = entry.status;
    const fetchedAt = absolute(entry.fetchedAt);
    if (!fetchedAt) return invalid('invalid_receipt_time');
    if (fetchedAt > cutoff) return invalid('future_receipt');
    record.fetchedAt = fetchedAt;
    if (entry.status === null) return issue(source, 'transport_error', false);
    if (entry.status !== 200) return issue(source, 'upstream_http_error', false);
    if (typeof entry.contentType !== 'string' || !/^application\/json(?:\s*;|$)/i.test(entry.contentType)) {
      return invalid('invalid_content_type');
    }
    if (!Number.isInteger(entry.size) || entry.size < 1 || entry.size > maxBytes ||
        typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      return invalid('invalid_receipt_integrity');
    }
    let bytes;
    try {
      bytes = await readBounded(join(directory, file), maxBytes);
    } catch {
      return invalid('invalid_sample_file');
    }
    if (bytes.length !== entry.size || sha256(bytes) !== entry.sha256) return invalid('sample_hash_mismatch');
    record.sha256 = entry.sha256;
    let payload;
    try {
      payload = parseJson(bytes);
    } catch {
      return invalid('invalid_json');
    }
    if (!object(payload) || payload.success !== true || payload.available !== true || payload.dataSource !== 'NOAA SWPC') {
      return invalid('invalid_source_payload');
    }

    const solar = source === 'solar';
    const metadata = payload.productMetadata?.xray;
    if (solar && payload.currentXRay === null && metadata?.state === 'unavailable' && metadata.observedAt == null) {
      return issue(source, 'observation_unavailable', false);
    }
    const time = absolute(solar ? payload.currentXRay?.timestamp : payload.timestamp);
    if (!time || (solar && time !== absolute(metadata?.observedAt))) return invalid('invalid_observation_time');
    if (time > fetchedAt) return invalid('future_observation');
    const data = resolveData({ [source]: payload }, cutoff)[source];
    if (data.observedAt !== time || data.value === null) return invalid('invalid_observation_value');

    samples[source] = payload;
    record.observedAt = data.observedAt;
    record.state = data.availability;
    if (data.availability === 'stale') issue(source, 'stale_observation', false);
    if (data.availability === 'partial' || data.otherProductsPartial) issue(source, 'partial_observation', false);
  }

  if (receipts) {
    for (const source of sourceNames) await inspect(source);
  }
  const data = resolveData(samples, cutoff);
  const observationHashes = Object.fromEntries(sourceNames.map(source => [source, observationIdentity(source, data[source])]));
  return { data, sources, observationHashes, issues };
}
