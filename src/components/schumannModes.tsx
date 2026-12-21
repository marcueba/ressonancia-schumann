/** Colours of the Schumann modes, shared by the overview and the Histórico page. */
export const SCHUMANN_MODES = [
  { key: 'f1', label: 'F1', color: '#67e8dc' },
  { key: 'f2', label: 'F2', color: '#fcd56a' },
  { key: 'f3', label: 'F3', color: '#c58bef' },
] as const;

/**
 * Point marker: filled for a source-reported time, hollow when the time is an
 * estimate (timestampIsEstimated), so an estimate is never drawn as an observation.
 */
export function modeDot(color: string, radius: number) {
  return (props: { cx?: number; cy?: number; value?: unknown; payload?: { timestampIsEstimated?: boolean }; index?: number }) => {
    const { cx, cy, value, payload, index } = props;
    if (typeof cx !== 'number' || typeof cy !== 'number' || typeof value !== 'number') return <g key={index} />;
    return payload?.timestampIsEstimated
      ? <circle key={index} cx={cx} cy={cy} r={radius} fill="none" stroke={color} strokeWidth={1.5} data-estimated="true" />
      : <circle key={index} cx={cx} cy={cy} r={radius} fill={color} stroke="none" />;
  };
}

/** Axis label for a time span, always in UTC like the rest of the overview. */
export function utcTick(value: number, spanMs: number): string {
  const options: Intl.DateTimeFormatOptions = spanMs <= 2 * 86_400_000
    ? { timeZone: 'UTC', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : { timeZone: 'UTC', day: '2-digit', month: '2-digit' };
  return new Intl.DateTimeFormat('pt-BR', options).format(value).replace(',', '');
}
