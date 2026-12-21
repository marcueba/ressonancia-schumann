import assert from 'node:assert/strict';
import test from 'node:test';
import jpeg from 'jpeg-js';
import { CHART_FONT, latestReading, readFrequencyChart, type ChartMode } from '../server/services/tomsk-frequencies';

/**
 * Draws a chart with the exact layout of the SOS-70 one, from known values, so
 * the reader is checked against numbers and not against another image reader.
 */
interface Drawing {
  days?: string[]; until?: number; hide?: Partial<Record<ChartMode, [number, number]>>;
  value?: (mode: ChartMode, step: number) => number; tops?: Partial<Record<ChartMode, [number, number]>>;
  label?: (mode: ChartMode, k: number, text: string) => string; frame?: boolean;
}
const GREEN = [0, 150, 0], COLOURS: Record<ChartMode, number[]> = { f1: [235, 235, 235], f2: [235, 235, 0], f3: [230, 20, 20] };
const AXES: Record<ChartMode, { x: number; y: number; top: number; step: number }> = {
  f1: { x: 33, y: 30, top: 8.2, step: 0.18 }, f2: { x: 952, y: 90, top: 14.6, step: 0.3 }, f3: { x: 31, y: 150, top: 20.8, step: 0.4 },
};
const wave = (mode: ChartMode, step: number) => ({ f1: 7.75, f2: 13.9, f3: 19.9 })[mode] + Math.sin(step / 9) * ({ f1: 0.2, f2: 0.3, f3: 0.35 })[mode];

function draw({ days = ['19.12.2026', '20.12.2026', '21.12.2026'], until = 260, hide = {}, value = wave, tops = {}, label = (_m, _k, t) => t, frame = true }: Drawing = {}) {
  const width = 1006, height = 340, data = Buffer.alloc(width * height * 3);
  const put = (x: number, y: number, colour: number[]) => { if (x >= 0 && x < width && y >= 0 && y < height) data.set(colour, (y * width + x) * 3); };
  const write = (text: string, x: number, y: number, colour: number[]) => {
    for (const char of text) {
      if (char === '.') { put(x + 2, y + 8, colour); x += 6; continue; }
      const rows = CHART_FONT[char]; const offset = rows[0].length === 3 ? 1 : 0;
      rows.forEach((row, dy) => [...row].forEach((cell, dx) => { if (cell === '#') put(x + dx + offset, y + dy, colour); }));
      x += 6 + (rows[0].length === 6 ? 1 : 0);
    }
  };
  if (frame) for (let x = 71; x <= 935; x++) for (let y = 30; y <= 310; y += 20) put(x, y, GREEN);
  days.forEach((day, i) => write(day, 71 + 288 * i + 116, 7, [255, 255, 255]));
  for (const mode of ['f3', 'f2', 'f1'] as const) {
    const [top, step] = tops[mode] ?? [AXES[mode].top, AXES[mode].step], { x, y } = AXES[mode];
    for (let k = 0; k < 6; k++) write(label(mode, k, (top - step * k).toFixed(2)), x, y + 20 * k - 1, COLOURS[mode]);
    // The plotter joins the points (one every 3 px) and truncates to whole pixels.
    const at = (i: number) => y + (top - value(mode, i)) / (step / 20);
    let last: number | null = null;
    for (let px = 0; px <= until * 3; px++) {
      const i = Math.floor(px / 3), t = (px % 3) / 3, row = Math.floor(at(i) + (at(i + 1) - at(i)) * t);
      const hidden = hide[mode] && px >= hide[mode]![0] * 3 && px <= hide[mode]![1] * 3;
      if (!hidden) for (let v = Math.min(row, last ?? row); v <= Math.max(row, last ?? row); v++) put(71 + px, v, COLOURS[mode]);
      last = row;
    }
  }
  return { width, height, data };
}
const throughJpeg = (image: ReturnType<typeof draw>) => {
  const rgba = Buffer.alloc(image.width * image.height * 4, 255);
  for (let i = 0; i < image.width * image.height; i++) image.data.copy(rgba, i * 4, i * 3, i * 3 + 3);
  return jpeg.decode(jpeg.encode({ width: image.width, height: image.height, data: rgba }, 92).data, { useTArray: true, formatAsRGBA: false });
};
const NOW = Date.parse('2026-12-21T12:14:00Z');

test('reads back known values within one pixel of the scale, with the real time in UTC', () => {
  const chart = readFrequencyChart(draw());
  assert.equal(chart.firstDay, '2026-12-19');
  assert.equal(new Date(chart.times[0]).toISOString(), '2026-12-18T17:00:00.000Z', 'midnight in Tomsk is 17:00 UTC');
  assert.equal(chart.times[1] - chart.times[0], 15 * 60_000);
  for (const mode of ['f1', 'f2', 'f3'] as const) {
    const errors = chart.series[mode].flatMap((v, i) => v === null ? [] : [Math.abs(v - wave(mode, i))]);
    assert.ok(errors.length > 200, `${mode}: ${errors.length}`);
    const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
    assert.ok(mean < AXES[mode].step / 20, `${mode}: mean error ${mean}`);
    assert.ok(Math.max(...errors) < 0.06, `${mode}: max error ${Math.max(...errors)}`);
  }
  const reading = latestReading(chart, NOW)!;
  assert.equal(reading.timestamp, '2026-12-21T09:45:00.000Z', 'the last plotted point may still change and is skipped');
  assert.ok(Math.abs(reading.f1 - wave('f1', 259)) < 0.02);
});

test('survives JPEG compression', () => {
  const chart = readFrequencyChart(throughJpeg(draw()));
  const errors = chart.series.f1.flatMap((v, i) => v === null ? [] : [Math.abs(v - wave('f1', i))]);
  assert.ok(errors.length > 200 && errors.reduce((a, b) => a + b, 0) / errors.length < 0.02);
});

test('days with one digit and month and year turns are read', () => {
  assert.equal(readFrequencyChart(draw({ days: ['31.12.2026', '1.01.2027', '2.01.2027'] })).firstDay, '2026-12-31');
});

test('a hidden line gives no value: another instant is used or the mode stays empty', () => {
  const recent = readFrequencyChart(draw({ hide: { f3: [257, 260] } }));
  const reading = latestReading(recent, NOW)!;
  assert.equal(reading.timestamp, '2026-12-21T09:00:00.000Z', 'the newest instant with the three modes, within one hour');
  assert.ok(reading.f3 !== null);
  const longer = latestReading(readFrequencyChart(draw({ hide: { f3: [240, 260] } })), NOW)!;
  assert.equal(longer.timestamp, '2026-12-21T09:45:00.000Z');
  assert.equal(longer.f3, null);
  assert.equal(latestReading(readFrequencyChart(draw({ hide: { f1: [0, 260] } })), NOW), null, 'without F1 there is no reading');
});

test('values outside the physical range of a mode are discarded', () => {
  const chart = readFrequencyChart(draw({ value: (mode, i) => mode === 'f1' && i > 200 ? 9.1 : wave(mode, i), tops: { f1: [9.3, 0.4] } }));
  assert.ok(chart.series.f1.slice(202, 259).every(v => v === null));
});

test('F1 is not read behind the station logo, and a point in the future is refused', () => {
  const chart = readFrequencyChart(draw({ until: 287 }));
  assert.ok(chart.series.f1.slice(278).every(v => v === null));
  assert.ok(latestReading(chart, NOW)!.timestamp <= new Date(NOW).toISOString());
});

test('an unclear frame, date or scale returns an error instead of a number', () => {
  const cases: Array<[Drawing | null, string]> = [
    [{ frame: false }, 'frame_not_found'],
    [{ days: ['19.12.2026', '21.12.2026', '22.12.2026'] }, 'dates_inconsistent'],
    [{ days: ['30.02.2026', '31.02.2026', '1.03.2026'] }, 'date_unreadable'],
    [{ label: (m, k, t) => m === 'f1' && k === 2 ? '7.24' : t }, 'axis_inconsistent_f1'],
    [{ label: (m, k, t) => m === 'f3' && k < 3 ? '' : t }, 'axis_unreadable_f3'],
  ];
  for (const [drawing, code] of cases) assert.throws(() => readFrequencyChart(draw(drawing!)), { code });
  assert.throws(() => readFrequencyChart({ width: 1540, height: 460, data: Buffer.alloc(1540 * 460 * 3) }), { code: 'unexpected_dimensions' });
});

test('the live provider reads the station chart, keeps the last good reading on failure and never contacts another source', async () => {
  const { SchumannProvider } = await import('../server/providers/SchumannProviders');
  const { apiCache } = await import('../server/services/cache');
  const mode = process.env.DATA_MODE, originalFetch = globalThis.fetch, originalSet = apiCache.set;
  process.env.DATA_MODE = 'live';
  apiCache.set = () => {};
  const today = new Date(Date.now() + 7 * 3_600_000), day = (back: number) => {
    const d = new Date(today.getTime() - back * 86_400_000);
    return `${d.getUTCDate()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
  };
  const chart = draw({ days: [day(2), day(1), day(0)], until: 192 + Math.floor(today.getUTCHours() * 4) - 4 });
  const rgba = Buffer.alloc(chart.width * chart.height * 4, 255);
  for (let i = 0; i < chart.width * chart.height; i++) chart.data.copy(rgba, i * 4, i * 3, i * 3 + 3);
  const bytes = jpeg.encode({ width: chart.width, height: chart.height, data: rgba }, 92).data;
  const serve = (response: () => Response) => { globalThis.fetch = (async (url: unknown) => { assert.equal(String(url), 'https://sos70.ru/provider.php?file=srf.jpg'); return response(); }) as typeof fetch; };
  try {
    const fresh = new SchumannProvider('tomsk', 'test');
    serve(() => new Response(null, { status: 503 }));
    assert.deepEqual([(await fresh.getCurrent()).success, (await fresh.getCurrent()).errorCode], [false, 'upstream_http_error']);
    serve(() => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }));
    assert.equal((await fresh.getCurrent()).errorCode, 'invalid_image');
    serve(() => new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }));
    const good = await fresh.getCurrent();
    assert.equal(good.success, true, good.errorCode);
    assert.equal(good.data?.timestamp_basis, 'chart_axis');
    serve(() => new Response(null, { status: 503 }));
    const kept = await fresh.getCurrent();
    assert.equal(kept.success, true);
    assert.equal(kept.data?.timestamp, good.data?.timestamp, 'the time stays the one of the reading');
  } finally {
    globalThis.fetch = originalFetch; apiCache.set = originalSet;
    if (mode === undefined) delete process.env.DATA_MODE; else process.env.DATA_MODE = mode;
  }
});
