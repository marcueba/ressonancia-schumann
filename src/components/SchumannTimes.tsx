import type { CurrentResonanceData } from '../types';
import { formatObservationTime, type ObservationTimeZone } from '../utils/observationTime';
import { schumannAvailability } from '../utils/schumannState';

export function SchumannTimes({ data, zone }: { data: CurrentResonanceData; zone: ObservationTimeZone }) {
  if (schumannAvailability(data) === 'unavailable' || !data.timestamp) return null;
  return <div className="flex flex-col gap-1 text-[11px]">
    <span className="text-text-muted">Horário da leitura, no gráfico da estação</span>
    <span className="text-text-main font-medium">{formatObservationTime(data.timestamp, zone)}</span>
  </div>;
}
