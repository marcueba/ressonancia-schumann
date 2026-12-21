import { useSEO } from '../hooks/useSEO';
import { useEffect, useState, useMemo } from 'react';
import { dataProvider } from '../data/dataProvider';
import { HistoricalDataPoint } from '../types';
import { Card, CardTitle } from '../components/ui/Card';
import { SchumannTimelineChart, Range } from '../components/SchumannTimelineChart';
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { historyRangeFromSearch, historyRecordsFromNavigation } from '../utils/historyNavigation';
import { sourceLabel } from '../utils/schumannState';

export function HistoryPage() {
  useSEO({ title: "Histórico da Ressonância Schumann | Frequências F1, F2 e F3", description: "Consulte o histórico observacional da Ressonância Schumann. Gráficos de variação temporal para as frequências F1, F2 e F3 nas últimas 24h, 7 dias ou mais.", path: "/historico" });

  const location = useLocation();
  const navigationType = useNavigationType();
  const [, setSearchParams] = useSearchParams();
  const range = historyRangeFromSearch(location.search);
  // A browser back/forward action changes the URL before its effect runs.
  // Keep the result tied to that navigation so an old period's rows/statistics
  // cannot appear under the new period's selected button and heading.
  const [result, setResult] = useState(() => {
    const transferred = historyRecordsFromNavigation(location.search, location.state, navigationType);
    return { key: location.key, data: transferred ?? [] as HistoricalDataPoint[], loading: transferred === null, error: false };
  });
  const matchingResult = result.key === location.key;
  const data = matchingResult ? result.data : [];
  const loading = !matchingResult || result.loading;
  const error = matchingResult && result.error;

  useEffect(() => {
    let active = true;
    const transferred = historyRecordsFromNavigation(location.search, location.state, navigationType);
    if (transferred) {
      setResult({ key: location.key, data: transferred, loading: false, error: false });
      return () => { active = false; };
    }
    setResult({ key: location.key, data: [], loading: true, error: false });
    dataProvider.getHistoricalData(range)
      .then(res => {
        if (!active) return;
        setResult({ key: location.key, data: res, loading: false, error: false });
      })
      .catch(err => {
        if (!active) return;
        console.error(err);
        setResult({ key: location.key, data: [], loading: false, error: true });
      });
    return () => { active = false; };
  }, [location.key, location.search, location.state, navigationType, range]);

  function selectRange(value: Range) {
    if (value === range) return;
    setResult(previous => ({ ...previous, loading: true, error: false }));
    setSearchParams(previous => {
      previous.set('range', value);
      return previous;
    }, { state: null });
  }

  const calcStats = (key: 'f1' | 'f2' | 'f3') => {
    const valid = data.map(d => d[key]).filter(v => v !== null) as number[];
    if (valid.length === 0) return null;
    const min = Math.min(...valid);
    const max = Math.max(...valid);
    const avg = valid.reduce((a, b) => a + b, 0) / valid.length;
    return { min: min.toFixed(2), max: max.toFixed(2), avg: avg.toFixed(2) };
  };

  const stats = useMemo(() => {
    return {
      f1: calcStats('f1'),
      f2: calcStats('f2'),
      f3: calcStats('f3')
    };
  }, [data]);

  const hasDerived = data.some(d => d.derivedFromImage);
  
  const qualitySummary = useMemo(() => {
    if (data.length === 0) return null;
    const counts = data.reduce((acc, curr) => {
      const q = curr.quality || 'Desconhecida';
      acc[q] = (acc[q] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    
    return Object.entries(counts).map(([q, count]) => `${count} com qualidade "${q}"`).join(', ');
  }, [data]);

  return (
    <div className="space-y-6 animate-in fade-in duration-700">
      <div className="mb-8">
        <h1 className="text-3xl font-light tracking-wide text-text-main mb-2">Histórico</h1>
        <p className="text-text-muted max-w-3xl leading-relaxed">
          Explore o histórico de variações na frequência observada.
        </p>
      </div>

      <SchumannTimelineChart 
        data={data}
        loading={loading}
        error={error}
        range={range}
        onRangeChange={selectRange}
        showCoverageStats={true}
      />

      {data.length > 0 && !loading && !error && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card className="p-6">
            <CardTitle as="h3" className="mb-4 text-lg">Qualidade dos Registros</CardTitle>
            <div className="space-y-4">
              <p className="text-sm text-text-muted">{qualitySummary}</p>
              <div className="mt-4 p-4 bg-surface-hover rounded-md border border-border">
                <h4 className="text-xs font-semibold text-text-main mb-2 uppercase tracking-wide">Sobre estes dados</h4>
                {hasDerived ? (
                  <p className="text-sm text-text-muted">
                    As frequências são medidas pela estação de Tomsk (Tomsk State University, SOS-70) e lidas automaticamente no gráfico que ela publica. As leituras feitas até dezembro de 2026 vieram de um serviço externo, a partir da mesma estação, com horário estimado.
                  </p>
                ) : (
                  <p className="text-sm text-text-muted">
                    Os dados disponíveis consistem nas observações persistidas em banco até o momento.
                  </p>
                )}
                {data.length > 0 && data[data.length - 1].sourceType && (
                  <p className="text-xs text-text-muted mt-2 pt-2 border-t border-border">
                    Fonte: {sourceLabel(data[data.length - 1].sourceType)}
                  </p>
                )}
              </div>
            </div>
          </Card>

          <Card className="p-6">
            <CardTitle as="h3" className="mb-4 text-lg">Resumo Estatístico</CardTitle>
            {data.length < 10 ? (
              <div className="py-2 text-center h-full flex flex-col justify-center">
                <p className="text-text-main font-medium mb-1">DADOS AINDA INSUFICIENTES PARA ANÁLISE ESTATÍSTICA</p>
                <p className="text-sm text-text-muted max-w-sm mx-auto">O histórico está sendo construído automaticamente. As estatísticas ganham significado à medida que novas observações são acumuladas (mínimo de 10 requeridas).</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {['f1', 'f2', 'f3'].map((key) => {
                  const s = stats[key as keyof typeof stats];
                  if (!s) return null;
                  const title = key === 'f1' ? 'Fundamental (F1)' : key === 'f2' ? 'Segundo Modo (F2)' : 'Terceiro Modo (F3)';
                  return (
                    <div key={key} className="space-y-2">
                      <h4 className="text-sm font-medium text-text-muted">{title}</h4>
                      <div className="flex justify-between border-b border-border pb-1">
                        <span className="text-sm">Média</span>
                        <span className="text-sm text-text-main font-medium">{s.avg} Hz</span>
                      </div>
                      <div className="flex justify-between border-b border-border pb-1">
                        <span className="text-sm">Mínima</span>
                        <span className="text-sm text-text-main">{s.min} Hz</span>
                      </div>
                      <div className="flex justify-between pb-1">
                        <span className="text-sm">Máxima</span>
                        <span className="text-sm text-text-main">{s.max} Hz</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
