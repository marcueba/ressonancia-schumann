import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShareCardModal } from '../src/components/ShareCardModal';

function render(data: { f1: number|null; f2: number|null; f3: number|null; timestamp: string|null }) {
  return renderToStaticMarkup(createElement(ShareCardModal, { isOpen: true, onClose() {}, data }));
}

test('historical share card uses one visible/exported card and explicit UTC, without claiming today', () => {
  const html = render({ f1: 7.1, f2: 13.4, f3: 20.8, timestamp: '2020-01-02T03:04:05Z' });
  assert.equal((html.match(/data-share-card=/g) || []).length, 1);
  assert.match(html, /02\/01\/2020, 03:04:05 UTC/);
  assert.match(html, /Última observação disponível/);
  assert.doesNotMatch(html, /HOJE|Dados atuais|display:none|Invalid Date/);
  assert.match(html, /Tomsk State University/);
  assert.doesNotMatch(html, /INTENSIDADE/);
});

test('missing values leave the card and an invalid time never becomes a date', () => {
  const missing = render({ f1: null, f2: null, f3: null, timestamp: 'invalid' });
  assert.match(missing, /SEM OBSERVAÇÃO VÁLIDA/);
  assert.doesNotMatch(missing, /—|>F[123]</);
  assert.doesNotMatch(missing, /NaN|Invalid Date|1970|>0\.0</);
  const partial = render({ f1: 7.8, f2: null, f3: 0, timestamp: '2026-11-05T15:45:00Z' });
  assert.match(partial, />F1</);
  assert.doesNotMatch(partial, />F2<|>F3</, 'zero Hz is not a mode');
  const timestampOnly = render({ f1: null, f2: null, f3: null, timestamp: '2026-11-05T15:42:00Z' });
  assert.match(timestampOnly, /SEM OBSERVAÇÃO VÁLIDA|Schumann indisponível/);
  assert.doesNotMatch(timestampOnly, /Última observação disponível|05\/11\/2026, 15:42:00 UTC/);
});
