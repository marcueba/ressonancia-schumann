/**
 * Freshness of the three data sources shown on the site.
 *
 * /healthz must stay a cheap liveness probe (Render takes the instance out of
 * rotation on a non-2xx), so the checks run in the background and the probe
 * only reads the last result. /healthz/dados exposes the same result with 503
 * when a source is late, for an external monitor.
 */

/** Normal maximum age of each source before it counts as late. */
export const FRESHNESS_LIMITS = Object.freeze({
  /** Newest stored measurement. The collector runs a few times a day. */
  historicoHoras: 12,
  /** Newest reading of the SOS-70 chart. F1 passes behind the logo for up to 2.5 h a day. */
  tomskHoras: 6,
  /** BGS publishes the previous day at about 10:15 UTC; before 11:00 UTC two days back is normal. */
  bgsPublicacaoUtcHora: 11,
});

const DAY_MS = 86_400_000;

function utcDay(ms) { return new Date(ms).toISOString().slice(0, 10); }

/** Pure evaluation. A value of null means the source could not be read. */
export function evaluateFreshness({ historyLatest, tomskUpdated, bgsDates }, now = Date.now()) {
  const fontes = {};
  const age = value => { const t = Date.parse(value ?? ''); return Number.isFinite(t) ? (now - t) / 3_600_000 : null; };

  const h = age(historyLatest);
  fontes.historico = h === null ? 'sem_leitura' : h > FRESHNESS_LIMITS.historicoHoras ? 'atrasado' : 'ok';

  const t = age(tomskUpdated);
  fontes.tomsk = t === null ? 'sem_leitura' : t > FRESHNESS_LIMITS.tomskHoras ? 'atrasado' : 'ok';

  const dates = Array.isArray(bgsDates) ? bgsDates.filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
  if (!dates.length) fontes.bgs = 'sem_leitura';
  else {
    const daysBack = new Date(now).getUTCHours() < FRESHNESS_LIMITS.bgsPublicacaoUtcHora ? 2 : 1;
    const expected = utcDay(now - daysBack * DAY_MS);
    fontes.bgs = dates.every(d => d >= expected) ? 'ok' : 'atrasado';
  }

  const atrasados = Object.keys(fontes).filter(key => fontes[key] !== 'ok');
  return { status: atrasados.length ? 'atrasado' : 'ok', atrasados, fontes, verificadoEm: new Date(now).toISOString() };
}

/**
 * Background monitor. getters return the raw values (or throw); refresh()
 * never rejects, and snapshot() never waits.
 */
export function createFreshnessMonitor({ getHistoryLatest, getTomskUpdated, getBgsDates, intervalMs = 10 * 60_000, now = () => Date.now() }) {
  let last = null;
  let running = null;
  let lastStart = 0;
  const read = async getter => { try { return await getter(); } catch { return null; } };

  async function refresh() {
    if (running) return running;
    lastStart = now();
    running = (async () => {
      const [historyLatest, tomskUpdated, bgsDates] = await Promise.all([
        read(getHistoryLatest), read(getTomskUpdated), read(getBgsDates),
      ]);
      last = evaluateFreshness({ historyLatest, tomskUpdated, bgsDates }, now());
      return last;
    })().finally(() => { running = null; });
    return running;
  }

  return {
    refresh,
    /** Last result, or null before the first check finishes. Starts a check when due. */
    snapshot() {
      if (!running && now() - lastStart >= intervalMs) refresh();
      return last;
    },
  };
}
