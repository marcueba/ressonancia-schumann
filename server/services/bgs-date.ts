import type { RgbImage } from './tomsk-frequencies';
import type { BgsChannel } from '../../shared/bgs';

/**
 * Reads the date printed in the title of a BGS daily spectrogram
 * ("Spectrogram for Channel X (North) 2026-12-20").
 *
 * The image is always drawn by the same program at 700 × 600 with the same
 * font, so each digit is compared with that font (DejaVu Sans, 0–9 ink
 * levels). Anything that does not match clearly returns null, and the site
 * keeps the previous image.
 */
const DIGITS: Record<string, string[]> = {
  '0': ['004897300', '059546930', '195000780', '491000392', '590000194', '680000095', '780000095', '680000095', '590000194', '491000392', '195000780', '059546930', '004897300'],
  '1': ['25799000', '59789000', '10059000', '00059000', '00059000', '00059000', '00059000', '00059000', '00059000', '00059000', '00059000', '14479443', '29999997'],
  '2': ['15798620', '58644892', '20000187', '00000068', '00000078', '00000295', '00001880', '00007820', '00079200', '00693000', '05940000', '49733333', '69999999'],
  '3': ['37898620', '46434892', '00000195', '00000096', '00112694', '00899950', '00234750', '00000185', '00000068', '00000069', '10000197', '86445892', '57898620'],
  '4': ['000029910', '000079910', '000485910', '001845910', '005705910', '029205910', '076005910', '391005910', '861115921', '999999997', '333336932', '000005910', '000005910'],
  '5': ['59999990', '59433330', '59100000', '59100000', '59999610', '45335980', '00000394', '00000087', '00000077', '00000087', '10000494', '96446970', '58998500'],
  '6': ['001589860', '018843460', '068100000', '194000000', '493799610', '598634980', '697000394', '594000096', '494000086', '395000095', '088000493', '039745970', '003798500'],
  '7': ['89999998', '33333495', '00000492', '00000880', '00002950', '00005910', '00008700', '00029400', '00069100', '00087000', '00393000', '00691000', '00960000'],
  '8': ['015898510', '088545970', '393000592', '492000491', '197213860', '038999600', '037435950', '292000491', '680000294', '780000294', '592000592', '199546970', '016898500'],
  '9': ['004898500', '059645970', '196000493', '393000196', '392000098', '294000399', '079313899', '017999578', '000121087', '000000195', '000000691', '055447930', '037997200'],
};
const TITLE_TOP = 51, TITLE_ROWS = 15, GLYPH_ROWS = 13;
/** Left edge of the printed year: the title is centred, so it differs per channel. */
const YEAR_X: Record<BgsChannel, number> = { north: 444, east: 438 };

export function readBgsDate(image: RgbImage, channel: BgsChannel): string | null {
  const { width, height, data } = image;
  if (width !== 700 || height !== 600 || data.length !== width * height * 3) return null;
  const ink = (x: number, y: number) => {
    const i = (y * width + x) * 3;
    return (255 - (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])) / 255;
  };
  const lit = (x: number) => { for (let y = 0; y < TITLE_ROWS; y++) if (ink(x, TITLE_TOP + y) > 0.24) return true; return false; };
  const glyphs: Array<[number, number]> = [];
  for (let x = YEAR_X[channel] - 5; x < YEAR_X[channel] + 110;) {
    if (!lit(x)) { x++; continue; }
    let end = x + 1;
    while (lit(end) && end - x < 14) end++;
    glyphs.push([x, end]);
    x = end;
  }
  if (glyphs.length !== 10 || Math.abs(glyphs[0][0] - YEAR_X[channel]) > 2) return null;

  let text = '';
  for (const [index, [from, to]] of glyphs.entries()) {
    if (index === 4 || index === 7) {
      let rows = 0;
      for (let y = 0; y < TITLE_ROWS; y++) for (let x = from; x < to; x++) if (ink(x, TITLE_TOP + y) > 0.3) { rows++; break; }
      if (rows > 4 || to - from > 7) return null;
      text += '-';
      continue;
    }
    const scored = Object.entries(DIGITS).map(([digit, rows]) => {
      let best = Infinity;
      // The title starts on a fraction of a pixel, hence the small search.
      for (const drop of [0, 1]) for (let shift = -1; shift <= 1; shift++) {
        let error = 0;
        for (let y = 0; y < GLYPH_ROWS; y++) for (let x = -1; x < 11; x++) {
          error += (ink(from + x + shift, TITLE_TOP + drop + y) - Number(rows[y][x] ?? 0) / 9) ** 2;
        }
        best = Math.min(best, error);
      }
      return { digit, error: best };
    }).sort((a, b) => a.error - b.error);
    if (scored[0].error > 14 || scored[1].error < scored[0].error * 1.35) return null;
    text += scored[0].digit;
  }
  const time = Date.parse(text + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text ? text : null;
}
