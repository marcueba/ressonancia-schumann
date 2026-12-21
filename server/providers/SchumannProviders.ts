import { ProviderResponse, NormalizedSchumannData } from '../types';
import { apiCache } from '../services/cache';
import jpeg from 'jpeg-js';
import { schumannFromTomskChart } from '../services/schumann-contract';
import { fetchTomskSpectrogram, SpectrogramError } from '../services/spectrogram';
import { ChartError, latestReading, readFrequencyChart, TOMSK_FREQUENCY_CHART_URL } from '../services/tomsk-frequencies';

/** A failed query may repeat the last good reading, with its own time, for this long. */
const LAST_READING_MS = 6 * 3_600_000;

function generateMockSchumann(stationId: string): NormalizedSchumannData {
  const now = new Date().toISOString();
  return {
    stationId,
    timestamp: now,
    available: true,
    availability: 'available',
    timestamp_basis: 'demo',
    fundamental: { frequency: 7.83 + (Math.random() * 0.1 - 0.05), amplitude: null, quality: 'Alta' },
    mode2: { frequency: 14.2 + (Math.random() * 0.2 - 0.1), amplitude: null, quality: 'Alta' },
    mode3: { frequency: 20.5 + (Math.random() * 0.2 - 0.1), amplitude: null, quality: 'Média' },
    quality: 'Demo',
    source: 'Dados Demonstrativos',
    source_type: 'MOCK_GENERATOR',
    processing_method: 'RANDOM_WALK',
    is_primary_measurement: false,
    is_demo: true,
    collected_at: now
  };
}

export class SchumannProvider {
  private last: NormalizedSchumannData | null = null;
  constructor(private stationId: string, private sourceName: string) {}

  async getCurrent(): Promise<ProviderResponse<NormalizedSchumannData>> {
    const isLive = process.env.DATA_MODE === 'live';
    const cacheKey = `schumann_${this.stationId}`;

    if (!isLive) {
      return apiCache.resolve(cacheKey, async () => {
        const data = generateMockSchumann(this.stationId);
        const response: ProviderResponse<NormalizedSchumannData> = {
          success: true,
          data,
          timestamp: data.timestamp
        };
        apiCache.set(cacheKey, response, 60);
        return response;
      });
    }

    if (this.stationId !== 'tomsk') {
       return {
        success: false,
        error: `A fonte ${this.sourceName} não possui uma API JSON pública conectada.`,
        errorCode: 'source_not_connected',
        timestamp: null
      };
    }

    return apiCache.resolve(cacheKey, async () => {
      try {
        const image = await fetchTomskSpectrogram(undefined, undefined, undefined, TOMSK_FREQUENCY_CHART_URL);
        const chart = readFrequencyChart(jpeg.decode(image, { useTArray: true, formatAsRGBA: false }));
        const data = schumannFromTomskChart(latestReading(chart, Date.now()), this.stationId, new Date().toISOString());
        if (data.available) this.last = data;
        const result = { success: data.available === true, data, timestamp: data.timestamp,
          errorCode: data.available ? undefined : data.availability_reason };
        apiCache.set(cacheKey, result, 600); // the chart gains one point every 15 minutes
        return result;
      } catch (error) {
        const known = error instanceof SpectrogramError || error instanceof ChartError;
        const errorCode = known ? error.code : 'provider_error';
        console.warn(`[Tomsk SOS-70] ${errorCode}`);
        const last = this.last;
        const result: ProviderResponse<NormalizedSchumannData> = last?.timestamp && Date.now() - Date.parse(last.timestamp) < LAST_READING_MS
          ? { success: true, data: last, timestamp: last.timestamp, cached: true }
          : { success: false, errorCode, timestamp: null,
            error: error instanceof SpectrogramError ? error.message : 'Não foi possível ler o gráfico de frequências SOS-70.' };
        apiCache.set(cacheKey, result, 60);
        return result;
      }
    });
  }
}

export const tomskProvider = new SchumannProvider('tomsk', 'Tomsk / SOS-70');
export const bgsProvider = new SchumannProvider('bgs', 'BGS (Eskdalemuir)');
export const cumianaProvider = new SchumannProvider('cumiana', 'Cumiana');
export const etnaProvider = new SchumannProvider('etna', 'ETNA');
export const heartmathProvider = new SchumannProvider('heartmath', 'HeartMath GCI');
