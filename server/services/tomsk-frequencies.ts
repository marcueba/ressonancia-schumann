/**
 * Reads F1, F2 and F3 from the SOS-70 (Tomsk State University) frequency chart.
 *
 * srf.jpg is the station's own plot of its measured resonance frequencies: one
 * coloured line per mode, three days wide, with the dates and the scale printed
 * on it. The numbers come from the line position and the printed scale, never
 * from a guess: if the frame, the scale or the dates cannot be read
 * consistently, nothing is returned.
 */
export const TOMSK_FREQUENCY_CHART_URL = 'https://sos70.ru/provider.php?file=srf.jpg';
/** SOS-70 plots Tomsk civil time, UTC+7 all year. */
const TOMSK_UTC_OFFSET_HOURS = 7;

export interface RgbImage { width: number; height: number; data: Uint8Array | Buffer }
export type ChartMode = 'f1' | 'f2' | 'f3';
export interface ChartPoint { hz: number; at: number }
export interface FrequencyChart {
  /** First day printed on the chart (YYYY-MM-DD, Tomsk civil date). */
  firstDay: string;
  axes: Record<ChartMode, { topHz: number; hzPerPixel: number; topY: number }>;
  /** Each point is the station's 15-minute mean, plotted at the start of its window; null where hidden or absent. */
  series: Record<ChartMode, Array<number | null>>;
  /** UTC milliseconds of each grid position. */
  times: number[];
  /** Index of the last plotted point (its window may still be open), or -1. */
  lastIndex: number;
}

export class ChartError extends Error { constructor(public code: string) { super(code); } }

// Fixed layout of the 1006 × 340 chart.
const WIDTH = 1006, HEIGHT = 340;
const X0 = 71, PX_PER_DAY = 288, STEP_PX = 3, Y_TOP = 30, Y_BOTTOM = 310, GRID = 20;
// The SOS-70 logo covers the top right corner. F1 runs there, and only its low
// values would stay visible, so F1 is not read at all to the right of this column.
const LOGO = { x: 905, y: 84 };
const LABELS: Record<ChartMode, { x0: number; x1: number; topY: number; threshold: number }> = {
  f1: { x0: 27, x1: 60, topY: 30, threshold: 110 },
  f2: { x0: 948, x1: 984, topY: 90, threshold: 110 },
  f3: { x0: 27, x1: 60, topY: 150, threshold: 45 },
};
/** Physical range of each mode; a value outside it is not that mode. */
export const MODE_RANGE: Record<ChartMode, [number, number]> = { f1: [6.8, 8.9], f2: [12.4, 15.6], f3: [18.2, 22.2] };

export const CHART_FONT: Record<string, string[]> = {
  '0': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  '1': ['..#', '###', '..#', '..#', '..#', '..#', '..#', '..#', '..#'],
  '2': ['.###.', '#...#', '....#', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '3': ['.###.', '#...#', '....#', '....#', '..##.', '....#', '....#', '#...#', '.###.'],
  '4': ['....#.', '...##.', '...##.', '..#.#.', '..#.#.', '.#..#.', '.#####', '....#.', '....#.'],
  '5': ['#####', '#....', '#....', '####.', '#...#', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#...#', '#....', '#....', '####.', '#...#', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '...#.', '..#..', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '#...#', '.###.', '#...#', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '#...#', '.####', '....#', '....#', '#...#', '.###.'],
};
const TRIMMED = Object.entries(CHART_FONT).map(([digit, rows]) => {
  const used = rows[0].split('').map((_, x) => rows.some(row => row[x] === '#'));
  const from = used.indexOf(true), to = used.lastIndexOf(true) + 1;
  return { digit, rows: rows.map(row => row.slice(from, to)) };
});

/** Exact-font reader: nine rows starting at y; returns null unless every character is clear. */
export function readChartText(luma: (x: number, y: number) => number, x0: number, x1: number, y: number, threshold: number): string | null {
  const on = (x: number, row: number) => luma(x, y + row) > threshold;
  const lit = (x: number) => { for (let row = 0; row < 9; row++) if (on(x, row)) return true; return false; };
  let text = '';
  for (let x = x0; x < x1;) {
    if (!lit(x)) { x++; continue; }
    let end = x + 1;
    while (end < x1 && lit(end)) end++;
    const width = end - x;
    if (width === 1) {
      let rows = 0;
      for (let row = 0; row < 9; row++) if (on(x, row)) rows++;
      if (rows > 2 || !on(x, 8)) return null;
      text += '.';
    } else {
      const scored = TRIMMED.filter(g => g.rows[0].length === width).map(g => {
        let wrong = 0;
        g.rows.forEach((line, row) => { for (let i = 0; i < width; i++) if ((line[i] === '#') !== on(x + i, row)) wrong++; });
        return { digit: g.digit, wrong };
      }).sort((a, b) => a.wrong - b.wrong);
      if (!scored.length || scored[0].wrong > 4 || (scored[1] && scored[1].wrong - scored[0].wrong < 2)) return null;
      text += scored[0].digit;
    }
    x = end;
  }
  return text || null;
}

function readAxis(luma: (x: number, y: number) => number, mode: ChartMode) {
  const label = LABELS[mode];
  const read: Array<{ k: number; hz: number }> = [];
  for (let k = 0; k < 6; k++) {
    const text = readChartText(luma, label.x0, label.x1, label.topY + k * GRID - 1, label.threshold);
    if (text && /^\d{1,2}\.\d{2}$/.test(text)) read.push({ k, hz: Number(text) });
  }
  if (read.length < 4) throw new ChartError(`axis_unreadable_${mode}`);
  const mk = read.reduce((s, p) => s + p.k, 0) / read.length, mh = read.reduce((s, p) => s + p.hz, 0) / read.length;
  const slope = read.reduce((s, p) => s + (p.k - mk) * (p.hz - mh), 0) / read.reduce((s, p) => s + (p.k - mk) ** 2, 0);
  const top = mh - slope * mk;
  // Labels are printed with two decimals, so an evenly spaced scale fits within 0.012 Hz.
  if (read.some(p => Math.abs(top + slope * p.k - p.hz) > 0.012) || slope > -0.02 || slope < -1) throw new ChartError(`axis_inconsistent_${mode}`);
  return { topHz: top, hzPerPixel: -slope / GRID, topY: label.topY };
}

function readFirstDay(luma: (x: number, y: number) => number, x0 = X0, dayWidth = PX_PER_DAY): string {
  const days: number[] = [];
  for (let d = 0; d < 3; d++) {
    const centre = x0 + dayWidth * d + dayWidth / 2;
    // The third date sits close to the logo, so its window is kept tight.
    const text = readChartText(luma, centre - 40, centre + 40, 7, 110);
    const match = text && /^(\d{1,2})\.(\d{2})\.(\d{4})$/.exec(text);
    if (!match) throw new ChartError('date_unreadable');
    const time = Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
    if (new Date(time).getUTCDate() !== Number(match[1]) || new Date(time).getUTCMonth() !== Number(match[2]) - 1) throw new ChartError('date_unreadable');
    days.push(time);
  }
  if (days[1] - days[0] !== 86_400_000 || days[2] - days[1] !== 86_400_000) throw new ChartError('dates_inconsistent');
  return new Date(days[0]).toISOString().slice(0, 10);
}

/** First of the three days printed on the SOS-70 spectrogram (1540 × 460), which uses the same font. */
export function readSpectrogramFirstDay({ width, height, data }: RgbImage): string {
  if (width !== 1540 || height !== 460 || data.length !== width * height * 3) throw new ChartError('unexpected_dimensions');
  return readFirstDay((x, y) => { const i = (y * width + x) * 3; return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; }, 60, 480);
}

const isColour: Record<ChartMode, (r: number, g: number, b: number) => boolean> = {
  f1: (r, g, b) => Math.min(r, g, b) > 125 && Math.max(r, g, b) - Math.min(r, g, b) < 70,
  f2: (r, g, b) => r > 120 && g > 120 && Math.min(r, g) - b > 50 && Math.abs(r - g) < 60,
  f3: (r, g, b) => r > 85 && r - Math.max(g, b) > 45,
};

export function readFrequencyChart(image: RgbImage): FrequencyChart {
  const { width, height, data } = image;
  if (width !== WIDTH || height !== HEIGHT || data.length !== width * height * 3) throw new ChartError('unexpected_dimensions');
  const at = (x: number, y: number) => (y * width + x) * 3;
  const luma = (x: number, y: number) => { const i = at(x, y); return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; };
  // The green frame must be exactly where the scale assumes it is.
  const green = (x: number, y: number) => { const i = at(x, y); return data[i + 1] > 60 && data[i + 1] - Math.max(data[i], data[i + 2]) > 25; };
  let frame = 0;
  for (let x = X0; x < 900; x++) { if (green(x, Y_TOP)) frame++; if (green(x, Y_BOTTOM)) frame++; }
  if (frame < 0.85 * 2 * (900 - X0)) throw new ChartError('frame_not_found');

  const firstDay = readFirstDay(luma);
  const axes = { f1: readAxis(luma, 'f1'), f2: readAxis(luma, 'f2'), f3: readAxis(luma, 'f3') };
  const start = Date.parse(firstDay + 'T00:00:00Z') - TOMSK_UTC_OFFSET_HOURS * 3_600_000;
  const steps = PX_PER_DAY * 3 / STEP_PX;
  const times = Array.from({ length: steps + 1 }, (_, i) => start + i * STEP_PX * (86_400_000 / PX_PER_DAY));

  // Vertical runs of a line in one column.
  const runs = (mode: ChartMode, x: number) => {
    const out: Array<[number, number]> = [];
    if (mode === 'f1' && x >= LOGO.x) return out;
    for (let y = Y_TOP - 1; y <= Y_BOTTOM; y++) {
      if (x >= LOGO.x && y <= LOGO.y) continue;
      const i = at(x, y);
      if (!isColour[mode](data[i], data[i + 1], data[i + 2])) continue;
      const last = out[out.length - 1];
      if (last && y - last[1] <= 2) last[1] = y; else out.push([y, y]);
    }
    return out;
  };
  let lastColumn = -1;
  const trace = (mode: ChartMode) => {
    const axis = axes[mode];
    const [low, high] = MODE_RANGE[mode];
    // One run per column: the longest, which is the line itself and not a JPEG speck.
    const columns = Array.from({ length: PX_PER_DAY * 3 + 1 }, (_, i) =>
      runs(mode, X0 + i).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0])));
    const line = columns.map(found => found[0] as [number, number] | undefined);
    // A second sizeable piece means another line hides part of this one here.
    const broken = columns.map(found => found.length > 1 && found[1][1] - found[1][0] >= 1);
    const joined = (a: [number, number], b: [number, number]) => a[0] - b[1] <= 2 && b[0] - a[1] <= 2;
    line.forEach((run, i) => { if (run) lastColumn = Math.max(lastColumn, i); });
    const centre = (run: [number, number]) => (run[0] + run[1]) / 2;
    const values: Array<number | null> = [];
    for (let step = 0; step <= steps; step++) {
      const i = step * STEP_PX;
      const own = line[i], before = line[i - 1], after = line[i + 1];
      // A point is only read where the line is continuous around it.
      if (!own || (!before && step > 0) || (!after && step < steps) || broken[i] || broken[i - 1] || broken[i + 1] ||
          (before && !joined(own, before)) || (after && !joined(own, after))) { values.push(null); continue; }
      let y = centre(own);
      if (before && after && own[1] - own[0] >= 2) {
        const from = centre(before) - y, to = centre(after) - y;
        if (from * to > 0) y = from < 0 ? own[1] : own[0]; // local extreme
        else {
          // Passing through: split the run in proportion to each side's steepness.
          const h1 = before[1] - before[0] + 1, h2 = after[1] - after[0] + 1;
          const share = h1 / (h1 + h2);
          y = from < 0 ? own[0] + (own[1] - own[0]) * share : own[1] - (own[1] - own[0]) * share;
        }
      }
      // The plotter truncates to whole pixels, so the true value sits half a pixel lower.
      const hz = axis.topHz - (y + 0.5 - axis.topY) * axis.hzPerPixel;
      values.push(hz >= low && hz <= high ? Math.round(hz * 100) / 100 : null);
    }
    return values;
  };
  const series = { f1: trace('f1'), f2: trace('f2'), f3: trace('f3') };
  return { firstDay, axes, times, series, lastIndex: lastColumn < 0 ? -1 : Math.ceil(lastColumn / STEP_PX) };
}

export interface FrequencyReading { timestamp: string; f1: number; f2: number | null; f3: number | null }

/**
 * Latest usable reading of the chart. The last plotted point is skipped: its
 * 15-minute window may still be open, and its value would change later. Within
 * one hour of the newest F1, an instant where the three modes are visible is
 * preferred over one where a line is hidden behind another.
 */
export function latestReading(chart: FrequencyChart, now: number): FrequencyReading | null {
  const at = (i: number): FrequencyReading | null => {
    const f1 = chart.series.f1[i];
    if (f1 === null || f1 === undefined || chart.times[i] > now) return null;
    return { timestamp: new Date(chart.times[i]).toISOString(), f1, f2: chart.series.f2[i], f3: chart.series.f3[i] };
  };
  let newest = -1;
  for (let i = chart.lastIndex - 1; i >= 0 && newest < 0; i--) if (at(i)) newest = i;
  if (newest < 0) return null;
  for (let i = newest; i >= Math.max(0, newest - 4); i--) {
    const reading = at(i);
    if (reading && reading.f2 !== null && reading.f3 !== null) return reading;
  }
  return at(newest);
}
