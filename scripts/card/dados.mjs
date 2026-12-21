import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const domain = 'ressonanciaschumann.com';
export const origins = {
  'solar.json': `https://${domain}/api/solar`,
  'geomagnetica.json': `https://${domain}/api/geomagnetic`,
};
/** What the site shows today; the card uses the same images and readings. */
export const dailyOrigins = {
  'atual.json': `https://${domain}/api/current`,
  'bgs.json': `https://${domain}/api/bgs/spectrograms`,
  'tomsk.jpg': `https://${domain}/api/spectrogram/tomsk`,
};
export const tomskSource = 'https://sos70.ru/';
export const tomskCredit = 'Tomsk State University, SOS-70';
/** @type {{ vertical: [number, number, string], og: [number, number, string] }} */
export const dimensions = { vertical: [1080, 1350, 'card.png'], og: [1200, 630, 'og.png'] };

export function validatePng(bytes, width, height) {
  if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) !== width ||
      bytes.readUInt32BE(20) !== height) {
    throw new Error(`A imagem não é um PNG válido de ${width} × ${height}.`);
  }
}
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const unavailable = () => ({ value: null, observedAt: null, availability: 'unavailable' });
const stamp = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});
export const displayTime = iso => `${stamp.format(new Date(iso)).replace(', ', ' · ')} BRT`;
export const localDate = iso => {
  const [day, month, year] = stamp.format(new Date(iso)).split(',')[0].split('/');
  return `${year}-${month}-${day}`;
};
const absolute = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const ageState = (iso, generationTime, maxMinutes) => {
  const age = Date.parse(generationTime) - Date.parse(iso);
  if (age < 0) return 'unavailable';
  return age > maxMinutes * 60_000 ? 'stale' : 'available';
};

function noaa(data) {
  return data?.success === true && data.available === true && data.dataSource === 'NOAA SWPC';
}

function solarFields(data, generationTime) {
  const source = data?.currentXRay;
  const meta = data?.productMetadata?.xray;
  if (!noaa(data) || (meta?.state !== 'available' && meta?.state !== 'partial') ||
      meta.kind !== 'measurement' || meta.timePrecision !== 'timestamp') return unavailable();
  const observedAt = absolute(meta.observedAt);
  if (!observedAt || observedAt !== absolute(source?.timestamp) || !Number.isFinite(source?.flux) ||
      source.flux <= 0 || source.energy !== '0.1-0.8nm' || !Number.isSafeInteger(source.satellite) ||
      typeof source.flareClass !== 'string' || !/^([ABCMX]\d+(\.\d+)?|<A1\.0)$/.test(source.flareClass)) return unavailable();
  const availability = ageState(observedAt, generationTime, 30);
  if (availability === 'unavailable') return unavailable();
  return {
    value: source.flareClass, flux: source.flux, satellite: source.satellite, observedAt,
    availability: availability === 'available' && meta.state === 'partial' ? 'partial' : availability,
    otherProductsPartial: Object.entries(data.productMetadata).some(([key, product]) =>
      key !== 'xray' && (product?.state === 'partial' || product?.state === 'unavailable')),
  };
}

function geoFields(data, generationTime) {
  if (!noaa(data) || !Number.isFinite(data.currentKp) || data.currentKp < 0 || data.currentKp > 9) return unavailable();
  const observedAt = absolute(data.timestamp);
  if (!observedAt || (!Array.isArray(data.history) || !data.history.some(row => absolute(row?.time_tag) === observedAt && row.kp === data.currentKp))) return unavailable();
  const availability = ageState(observedAt, generationTime, 6 * 60);
  if (availability === 'unavailable') return unavailable();
  const classification = data.currentKp < 3 ? 'Calma'
    : data.currentKp < 4 ? 'Instável'
      : data.currentKp < 5 ? 'Ativa · abaixo de G1' : 'Faixa de tempestade';
  return { value: data.currentKp, observedAt, availability, classification };
}

/** @param {{ solar?: unknown, geomagnetica?: unknown }} samples */
export function resolveData({ solar, geomagnetica }, generatedAt) {
  if (!absolute(generatedAt)) throw new Error('O horário de avaliação deve ter fuso.');
  return {
    tomsk: { presentation: 'source_link', sourceUrl: tomskSource },
    solar: solarFields(solar, generatedAt),
    geomagnetica: geoFields(geomagnetica, generatedAt),
  };
}

export async function loadSamples(directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'coleta.json'), 'utf8'));
  const result = {};
  for (const [file, url] of Object.entries(origins)) {
    const entry = manifest.find(value => value.file === file && value.url === url);
    if (!entry || entry.status !== 200) continue;
    const bytes = await readFile(join(directory, file));
    if (entry.size !== bytes.length || entry.sha256 !== sha256(bytes)) throw new Error(`Integridade divergente: ${file}`);
    if (/^application\/json\b/i.test(entry.contentType)) {
      try {
        result[file.replace('.json', '')] = JSON.parse(bytes.toString('utf8'));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
  }
  return { ...result, manifest: manifest.filter(entry => origins[entry.file] === entry.url) };
}
