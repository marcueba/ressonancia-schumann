import { createClient } from '@supabase/supabase-js';
import { tomskProvider } from '../providers/SchumannProviders';
import { isValidObservationTime } from './observation-time';

let supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '';
if (supabaseUrl && !supabaseUrl.startsWith('http')) {
  supabaseUrl = `https://${supabaseUrl}.supabase.co`;
}
// MUST USE SERVICE_ROLE FOR SERVER-SIDE INSERTS (Bypass RLS)
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!supabaseKey && process.env.DATA_MODE === 'live') {
  console.warn('[Collector] AVISO: SUPABASE_SERVICE_ROLE_KEY não configurada. As gravações falharão devido ao RLS.');
}
const supabase = supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null;

let isCollecting = false;

export type CollectorResult = 'persisted' | 'already_exists' | 'no_valid_observation' | 'error';

export async function runCollector(): Promise<CollectorResult> {
  if (isCollecting) {
    console.log('[Collector] Já existe uma coleta em andamento. Ignorando.');
    return 'error';
  }

  isCollecting = true;
  try {
    console.log('[Collector] Iniciando coleta Schumann...');
    
    // 1. Obtém a leitura atual
    const result = await tomskProvider.getCurrent();

    // A successfully parsed document can explicitly contain no observation.
    // Preserve the no-data job result; transport/parser failures remain errors.
    if (result.data?.available === false && result.data.availability === 'unavailable') {
      console.log('[Collector] Documento da fonte sem observação válida.');
      return 'no_valid_observation';
    }
    
    if (!result.success || !result.data) {
      console.error('[Collector] Falha ao obter dados do provider.');
      return 'error';
    }

    const data = result.data;

    if (!Number.isFinite(data.fundamental.frequency)) {
      console.log('[Collector] Ausência de observação válida (F1 inválido).');
      return 'no_valid_observation';
    }

    // A source timestamp is preferred. When the source gives none, the
    // estimate shown on the site (source update minus the image delay) is
    // persisted with timestamp_is_estimated = true, so it is never presented
    // as an observed time. A "last known" fallback document is not a new
    // reading and is never stored under a new estimated time.
    const observed = isValidObservationTime(data.timestamp);
    const estimated = !observed && data.timestamp_basis === 'source_update_minus_delay'
      && data.quality !== 'ultima_conhecida' && isValidObservationTime(data.estimated_observation_at);
    if (!observed && !estimated) {
      console.log('[Collector] Ausência de observação válida (sem horário da fonte nem estimativa).');
      return 'no_valid_observation';
    }
    const timestamp = (observed ? data.timestamp : data.estimated_observation_at) as string;

    // 7. Preparar payload de inserção (Normalizado)
    const payload = {
      station_id: data.stationId,
      timestamp, // Horário da observação: da fonte ou estimado (ver timestamp_is_estimated)
      timestamp_is_estimated: !observed,
      collected_at: data.collected_at,
      quality: data.quality,
      f1_hz: data.fundamental.frequency,
      f2_hz: data.mode2?.frequency ?? null,
      f3_hz: data.mode3?.frequency ?? null,
      source_type: data.source_type,
      derived_from_image: data.derived_from_image,
      processor: data.processing_method,
    };

    console.log(`[Schumann Job] horário ${observed ? 'da fonte' : 'estimado'}: ${timestamp}`);

    if (supabase) {
      const { error, data: insertedData } = await supabase.from('measurements').upsert(payload, { 
        onConflict: 'station_id, timestamp', 
        ignoreDuplicates: true 
      }).select();
      
      if (error) {
        console.error('[Collector] Erro no Supabase:', error.message);
        return 'error';
      } else {
        if (insertedData && insertedData.length > 0) {
          console.log('[Schumann Job] persisted');
          return 'persisted';
        } else {
          console.log('[Schumann Job] already exists');
          return 'already_exists';
        }
      }
    } else {
      console.error('[Collector] Supabase client não inicializado (falta credencial server-side).');
      return 'error';
    }
  } catch (err: any) {
    console.error('[Collector] Erro interno:', err.message);
    return 'error';
  } finally {
    isCollecting = false;
  }
}



/** Hours since the newest stored measurement, or null when it cannot be read. */
export async function latestMeasurementAgeHours(now = Date.now()): Promise<number | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('measurements').select('timestamp')
    .order('timestamp', { ascending: false }).limit(1);
  if (error || !Array.isArray(data) || !data[0]?.timestamp) return null;
  const latest = Date.parse(data[0].timestamp);
  return Number.isFinite(latest) ? (now - latest) / 3_600_000 : null;
}
