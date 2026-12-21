import type { CurrentResonanceData } from '../types';
import { getSchumannAvailability, isSchumannFrequency } from '../../shared/schumann';

export function schumannAvailability(data: CurrentResonanceData | null) {
  if (!data || data.available === false) return 'unavailable';
  return getSchumannAvailability([data.fundamental?.frequency, data.mode2?.frequency, data.mode3?.frequency]);
}

export function schumannStatus(data: CurrentResonanceData | null) {
  if (!data) return 'Falha ao consultar os dados Schumann';
  const availability = schumannAvailability(data);
  if (availability === 'unavailable') return 'Schumann indisponível — nenhuma frequência válida';
  if (data.is_historical) return availability === 'partial' ? 'Última leitura disponível (parcial)' : 'Última leitura disponível';
  return availability === 'partial' ? 'Leitura parcial de Tomsk' : 'Leitura recente de Tomsk';
}

/** Credit for a stored or current reading, from its recorded origin. */
export function sourceLabel(sourceType: string | null | undefined) {
  if (sourceType === 'sos70_frequency_chart') return 'Tomsk State University, SOS-70';
  if (sourceType === 'derived_spectrogram') return 'Tomsk State University, SOS-70 (leitura anterior, por serviço externo)';
  return sourceType || 'Não identificada';
}

export function displayFrequency(value: unknown, digits = 1) {
  return isSchumannFrequency(value) ? value.toFixed(digits) : '--';
}
