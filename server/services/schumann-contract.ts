import type { NormalizedSchumannData } from '../types';
import type { FrequencyReading } from './tomsk-frequencies';
import { getSchumannAvailability } from '../../shared/schumann';

export const TOMSK_SOURCE_NAME = 'Tomsk State University, SOS-70';
/** Stored with every reading (measurements.source_type / processor) so its origin is never ambiguous. */
export const TOMSK_SOURCE_TYPE = 'sos70_frequency_chart';
export const TOMSK_PROCESSOR = 'Leitura automática do gráfico de frequências SOS-70 (v1)';

/** A reading older than this is shown as historical, with its own date. */
const HISTORICAL_AFTER_MS = 24 * 3_600_000;

/** API document for one reading of the SOS-70 chart; null means the chart had no reliable F1. */
export function schumannFromTomskChart(reading: FrequencyReading | null, stationId: string, queriedAt: string): NormalizedSchumannData {
  const mode = (frequency: number | null | undefined) => ({ frequency: frequency ?? null, amplitude: null, quality: frequency == null ? 'sem_leitura' : 'ok' });
  const availability = getSchumannAvailability([reading?.f1, reading?.f2, reading?.f3]);
  return {
    stationId,
    // Read from the time axis printed on the chart, not from the download time.
    timestamp: reading?.timestamp ?? null, timestamp_basis: reading ? 'chart_axis' : null,
    available: availability !== 'unavailable', availability,
    availability_reason: availability === 'unavailable' ? 'no_valid_frequencies' : availability === 'partial' ? 'partial_frequencies' : undefined,
    is_historical: reading !== null && Date.parse(queriedAt) - Date.parse(reading.timestamp) > HISTORICAL_AFTER_MS,
    fundamental: mode(reading?.f1), mode2: mode(reading?.f2), mode3: mode(reading?.f3),
    quality: reading ? 'ok' : 'sem_leitura',
    source: TOMSK_SOURCE_NAME, source_type: TOMSK_SOURCE_TYPE, source_url: 'https://sos70.ru/',
    processing_method: TOMSK_PROCESSOR,
    derived_from_image: true, is_primary_measurement: false, is_demo: false, collected_at: queriedAt,
  };
}
