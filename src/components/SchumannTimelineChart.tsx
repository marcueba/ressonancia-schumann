import { useMemo } from 'react';
import { HistoricalDataPoint } from '../types';
import { Card, CardTitle } from './ui/Card';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Legend } from 'recharts';
import { CompactSchumannTimeline } from './CompactSchumannTimeline';
import { SCHUMANN_MODES, modeDot, utcTick } from './schumannModes';

export type Range = '24h' | '7d' | '30d' | '90d' | '1y';

export const RANGES: { value: Range; label: string }[] = [
  { value: '24h', label: '24 horas' },
  { value: '7d', label: '7 dias' },
  { value: '30d', label: '30 dias' },
  { value: '90d', label: '90 dias' },
  { value: '1y', label: '1 ano' },
];

interface SchumannTimelineChartProps {
  data: HistoricalDataPoint[];
  loading: boolean;
  error: boolean;
  range: Range;
  onRangeChange?: (range: Range) => void;
  showCoverageStats?: boolean;
  compact?: boolean;
}

export function SchumannTimelineChart({ 
  data, 
  loading, 
  error, 
  range, 
  onRangeChange,
  showCoverageStats = true,
  compact = false
}: SchumannTimelineChartProps) {
  
  const formatDate = (isoStr: string, detailed = false) => {
    try {
      const d = new Date(isoStr);
      const opts: Intl.DateTimeFormatOptions = detailed 
        ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }
        : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' };
      // Same zone as the overview: UTC, always labelled.
      return `${new Intl.DateTimeFormat('pt-BR', opts).format(d).replace(',', '')} UTC`;
    } catch {
      return '';
    }
  };

  const observedInterval = useMemo(() => {
    if (data.length < 2) return null;
    const first = new Date(data[0].timestamp).getTime();
    const last = new Date(data[data.length - 1].timestamp).getTime();
    const diffMs = last - first;
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    
    if (hours > 24) {
      const days = Math.floor(hours / 24);
      const remHours = hours % 24;
      return `${days}d ${remHours}h`;
    }
    return `${hours}h${minutes}min`;
  }, [data]);

  const rangeLabel = RANGES.find(r => r.value === range)?.label || '';

  // Points on a real time axis: x = milliseconds, spaced by the actual time between readings.
  const points = useMemo(() => data.map(point => ({ ...point, time: Date.parse(point.timestamp) }))
    .filter(point => Number.isFinite(point.time)), [data]);
  const first = points[0]?.time ?? 0;
  const last = points[points.length - 1]?.time ?? 0;
  const span = last - first;
  const hasEstimated = data.some(point => point.timestampIsEstimated);

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const point = payload[0]?.payload as HistoricalDataPoint | undefined;
      if (!point) return null;
      const label = point.timestamp;

      // Because recharts might pass multiple payloads if multiple series overlap perfectly on X,
      // but here we just show the selected one, or we show all lines for this timestamp.
      // The user wants:
      // F1
      // 8.10 Hz
      // 
      // 28/09/2026
      // 14:17
      // 
      // Qualidade: ok
      // Fonte: Dataset JSON — Ressonância Schumann Hoje
      // Dado derivado de espectrograma

      const dateTimeStr = formatDate(label, true);
      const parts = dateTimeStr.split(' ');
      const dateStr = parts[0];
      const timeStr = parts.length > 1 ? parts[1] : '';

      return (
        <div className="bg-surface border border-border p-4 rounded-lg shadow-lg text-sm min-w-[200px]">
          {payload.map((p: any, idx: number) => (
            <div key={idx} className="mb-3">
              <p className="font-bold text-text-main" style={{ color: p.color }}>{p.name}</p>
              {p.value != null && <p className="text-lg text-text-main mb-1">{`${p.value.toFixed(2)} Hz`}</p>}
            </div>
          ))}
          
          <div className="text-text-muted mt-3 mb-3 border-t border-border pt-2">
            <p>{dateStr}</p>
            <p>{timeStr}{parts.length > 2 ? ` ${parts[2]}` : ''}</p>
            {point.timestampIsEstimated && <p className="mt-1 text-amber-300">Horário estimado (a fonte não informa a hora)</p>}
          </div>

          <div className="text-text-muted text-xs space-y-1">
            {point.quality && <p>Qualidade: {point.quality}</p>}
            {point.sourceType && <p>Fonte: {point.sourceType}</p>}
            {point.derivedFromImage && <p className="text-amber-500 mt-1">Dado derivado de espectrograma</p>}
          </div>
        </div>
      );
    }
    return null;
  };

  if (compact) return <CompactSchumannTimeline data={data} loading={loading} error={error} range={range} onRangeChange={onRangeChange} />;

  return (
    <div className="min-w-0 space-y-4">
      {onRangeChange && (
        <div className="flex flex-wrap gap-2 pb-2" role="group" aria-label="Período do histórico">
          {RANGES.map((r) => (
            <button 
              key={r.value}
              onClick={() => onRangeChange(r.value)}
              aria-pressed={range === r.value}
              className={`min-h-10 px-4 py-2 rounded-full text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                range === r.value ? 'bg-primary text-background' : 'bg-surface hover:bg-surface-hover text-text-main border border-border'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}

      {showCoverageStats && data.length > 0 && !loading && !error && (
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${observedInterval ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}>
          <Card className="p-4 flex flex-col justify-center">
            <span className="text-xs text-text-muted uppercase tracking-wider mb-1">Registros</span>
            <span className="text-xl text-text-main font-medium">{data.length}</span>
          </Card>
          {observedInterval && (
            <Card className="p-4 flex flex-col justify-center">
              <span className="text-xs text-text-muted uppercase tracking-wider mb-1">Intervalo dos registros</span>
              <span className="text-xl text-text-main font-medium">{observedInterval}</span>
            </Card>
          )}
          <Card className="p-4 flex flex-col justify-center">
            <span className="text-xs text-text-muted uppercase tracking-wider mb-1">Primeiro registro</span>
            <span className="text-sm text-text-main">{formatDate(data[0].timestamp, true)}</span>
          </Card>
          <Card className="p-4 flex flex-col justify-center">
            <span className="text-xs text-text-muted uppercase tracking-wider mb-1">Último registro</span>
            <span className="text-sm text-text-main">{formatDate(data[data.length - 1].timestamp, true)}</span>
          </Card>
        </div>
      )}

      <Card className="p-0 overflow-hidden">
        <div className="min-w-0 p-6 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <CardTitle as="h2" className="min-w-0 break-words">Evolução Observacional ({rangeLabel})</CardTitle>
          {!loading && !error && (
            <span className="text-xs text-text-muted bg-surface-hover px-2 py-1 rounded">
              {data.length} {data.length === 1 ? 'registro' : 'registros'} neste período
            </span>
          )}
        </div>
        
        {loading ? (
          <div className="h-[400px] w-full flex items-center justify-center bg-surface" role="status">
            <p className="text-text-muted">Carregando dados observacionais...</p>
          </div>
        ) : error ? (
          <div className="h-[400px] w-full p-6 flex flex-col items-center justify-center text-center bg-red-900/10" role="alert">
            <p className="text-red-400">Não foi possível consultar o histórico.</p>
            <p className="text-text-muted mt-2 max-w-lg">A falha de consulta não informa se existem registros neste período. Tente novamente mais tarde.</p>
          </div>
        ) : data.length === 0 ? (
          <div className="h-[400px] w-full p-6 flex flex-col items-center justify-center text-center bg-surface">
            <h2 className="text-xl font-medium text-text-main mb-2">Nenhum registro disponível neste período.</h2>
            <p className="text-text-muted max-w-lg">
              O sistema depende da proveniência validada. Lacunas longas significam ausência de registros disponíveis.
            </p>
            <p className="text-sm text-text-muted mt-3 max-w-lg">A janela consultada não garante cobertura completa.</p>
            {onRangeChange && range !== '90d' && <button type="button" onClick={() => onRangeChange('90d')}
              className="mt-4 min-h-11 rounded-lg border border-primary/40 bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
              Ver 90 dias
            </button>}
          </div>
        ) : (
          <div className="h-[400px] w-full min-w-0 px-3 py-6 pt-8 sm:px-6 relative" role="img" aria-label={`Gráfico de frequências F1, F2 e F3 com ${data.length} registros históricos. Apenas frequências presentes são desenhadas; lacunas não são interpoladas.`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 10, right: 20, bottom: 20, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                <XAxis 
                  dataKey="time"
                  type="number"
                  scale="time"
                  domain={span === 0 ? [first - 3_600_000, last + 3_600_000] : [first, last]}
                  stroke="var(--color-text-muted)" 
                  tick={{fill: 'var(--color-text-muted)', fontSize: 12}}
                  tickFormatter={(val) => utcTick(val, span)}
                  minTickGap={30}
                />
                <YAxis 
                  stroke="var(--color-text-muted)" 
                  tick={{fill: 'var(--color-text-muted)', fontSize: 12}}
                  tickFormatter={(val) => `${val} Hz`}
                  domain={['dataMin - 1', 'dataMax + 1']}
                />
                <RechartsTooltip content={<CustomTooltip />} cursor={{ strokeDasharray: '3 3' }} />
                <Legend verticalAlign="top" height={36} iconType="circle" />
                {SCHUMANN_MODES.map(mode => <Line key={mode.key} type="monotone" name={mode.label} dataKey={mode.key} stroke={mode.color} strokeWidth={0}
                  dot={modeDot(mode.color, 4)} activeDot={{r: 6, fill: mode.color}} connectNulls={false} isAnimationActive={false} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="px-6 pb-6 text-xs text-text-muted leading-relaxed">
          <p>Os pontos representam frequências presentes nos registros persistidos, espaçados pelo tempo real entre as leituras. Campos ausentes e intervalos sem registro não são interpolados. Horários em UTC.</p>
          {hasEstimated && <p className="mt-1">Círculo vazado: horário estimado (atualização da fonte menos o atraso da imagem), porque a fonte não informa a hora da leitura.</p>}
        </div>
      </Card>
    </div>
  );
}
