import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SchumannOverview } from '../src/components/SchumannOverview';
import type { CurrentResonanceData } from '../src/types';

const mode = (frequency: number | null) => ({ frequency, amplitude: null, quality: 'isolated test' });
function data(values: (number | null)[]): CurrentResonanceData {
  return { fundamental: mode(values[0]), mode2: mode(values[1]), mode3: mode(values[2]),
    source: 'isolated station', source_type: 'sos70_frequency_chart', timestamp: null };
}
const render = (data: CurrentResonanceData | null, loading = false) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SchumannOverview, { data, loading })));

test('Schumann absence has one compact status, never a fake observation', () => {
  const html = render({ ...data([null, null, null]), available: false });
  assert.match(html, /Sem nova observação válida para exibir/);
  assert.equal((html.match(/Schumann indisponível/g) || []).length, 1);
  assert.doesNotMatch(html, /Horário da leitura|Leitura recente|>0\.0<|>--<|>F1</);
});

test('valid and partial values retain their own source, date and availability state', () => {
  const valid = render({ ...data([7.8, 14.3, 20.8]), timestamp: '2026-11-05T14:42:00Z' });
  assert.match(valid, /Leitura recente de Tomsk/);
  assert.match(valid, /7\.80|14\.3|20\.8/);
  assert.match(valid, /Horário da leitura, no gráfico da estação/);
  assert.match(valid, /05\/11\/2026, 11:42:00 \(São Paulo, UTC-03:00\)/);
  assert.match(valid, /isolated station/);
  const partial = render(data([null, 14.3, null]));
  assert.match(partial, /Leitura parcial de Tomsk/);
  assert.match(partial, /14\.3/);
  assert.doesNotMatch(partial, />F1<|>F3<|>--</, 'sem valor, o modo sai da tela');
  assert.doesNotMatch(partial, /não informad/i, 'sem horário, a linha sai da tela');
  assert.doesNotMatch(partial, /Sem nova observação válida/);
});

test('technical failure, loading and historical readings remain distinct', () => {
  assert.match(render(null), /Falha ao consultar os dados Schumann/);
  assert.doesNotMatch(render(null), /Sem nova observação válida/);
  assert.match(render(null, true), /Consultando Schumann/);
  const historical = render({ ...data([7.8, null, null]), is_historical: true, timestamp: '2020-01-02T03:04:05Z' });
  assert.match(historical, /mais de 24 horas/);
  assert.match(historical, /02\/01\/2020/);
});
