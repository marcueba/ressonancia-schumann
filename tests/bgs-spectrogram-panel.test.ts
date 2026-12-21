import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BgsSpectrogramView, fetchBgsSpectrograms } from '../src/components/BgsSpectrogramPanel';
import type { BgsPanelState, BgsImageState } from '../src/components/BgsSpectrogramPanel';
import { BGS_ORIGINAL_URLS, BGS_SOURCE_PAGE_URL, BGS_STATION_ID } from '../shared/bgs';
import type { BgsChannel, BgsChannelMetadata, BgsSpectrogramsMetadata } from '../shared/bgs';

// Synthetic metadata only; no fixture is imported by production code.
function channel(id: BgsChannel): BgsChannelMetadata {
  const sha256 = (id === 'north' ? 'a' : 'b').repeat(64);
  return {
    channel: id, available: true, imageOrigin: 'remote',
    imageUrl: `/api/bgs/spectrograms/${id}/${sha256}.jpg`,
    originalUrl: BGS_ORIGINAL_URLS[id], sha256,
    fetchedAt: '2024-03-18T10:00:00Z', checkedAt: '2031-01-02T08:00:00Z', nextCheckAt: '2031-01-03T08:00:00Z',
    cacheState: 'cached', error: null,
    observedPeriod: { label: '17/03/2024 (data inscrita na imagem)', date: '2024-03-17', year: 2024, basis: 'date_read_from_image',
      ...(id === 'east' ? { note: 'Nota sintética do canal Leste.' } : {}) },
    credit: 'British Geological Survey © UKRI 2024',
  };
}
function metadata(): BgsSpectrogramsMetadata {
  return { stationId: BGS_STATION_ID, sourcePageUrl: BGS_SOURCE_PAGE_URL, channels: { north: channel('north'), east: channel('east') } };
}
function render(state: BgsPanelState, selectedChannel: BgsChannel = 'north', imageState: BgsImageState = 'loaded') {
  return renderToStaticMarkup(createElement(BgsSpectrogramView, { state, selectedChannel, imageState, onSelectChannel() {} }));
}

test('BGS loading and query failure stay explicit and independent from Tomsk', () => {
  const loading = render({ status: 'loading' });
  assert.match(loading, /Espectrogramas ELF — Eskdalemuir \/ BGS/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /Observações diárias, não em tempo real/);
  assert.match(loading, /não correspondem à estação Tomsk/);
  assert.match(loading, /aria-label="Canais do espectrograma BGS"/);
  assert.match(loading, /aria-pressed="true"/);
  assert.doesNotMatch(loading, /<img|F1|F2|F3|OGL/);
  assert.equal(render({ status: 'error' }), '', 'without data the panel leaves the page');
});

test('each selected channel embeds only its verified local image, completely and without recoloring', () => {
  for (const selected of ['north', 'east'] as const) {
    const html = render({ status: 'ready', metadata: metadata() }, selected);
    assert.match(html, new RegExp(`src="/api/bgs/spectrograms/${selected}/`));
    assert.doesNotMatch(html, new RegExp(`src="/api/bgs/spectrograms/${selected === 'north' ? 'east' : 'north'}/`));
    assert.equal((html.match(/<img /g) ?? []).length, 1);
    assert.match(html, /class="block h-auto w-full max-w-full"/);
    assert.doesNotMatch(html, /object-cover|filter:|clip-path|aspect-ratio|overflow-x-hidden|height="/);
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.ok(html.includes(`href="${BGS_ORIGINAL_URLS[selected]}"`));
    assert.match(html, /British Geological Survey © UKRI 2024/);
    assert.match(html, /uso não comercial/);
    assert.match(html, /Uso comercial exige autorização separada/);
    if (selected === 'east') assert.match(html, /Nota sintética do canal Leste/);
  }
});

test('the material period and credit year never become the check/download time or viewer year', () => {
  const originalTZ = process.env.TZ;
  try {
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
      process.env.TZ = zone;
      const html = render({ status: 'ready', metadata: metadata() });
      assert.match(html, /Data inscrita na imagem:<\/strong> 17\/03\/2024/);
      assert.match(html, /British Geological Survey © UKRI 2024/);
      assert.doesNotMatch(html, /UKRI 2031|18\/03\/2024|02\/01\/2031|imagem de ontem/);
    }
  } finally {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
});

test('a channel without an image leaves the panel; the other one takes its place', () => {
  const data = metadata();
  const gone = { available: false, imageUrl: null, sha256: null, credit: null, observedPeriod: null, imageOrigin: null, cacheState: 'unavailable', error: 'upstream_timeout' };
  Object.assign(data.channels.north, gone);
  const html = render({ status: 'ready', metadata: data }, 'north');
  assert.match(html, /src="\/api\/bgs\/spectrograms\/east\//);
  assert.doesNotMatch(html, /Canal Norte|indisponível/);
  Object.assign(data.channels.east, gone);
  assert.equal(render({ status: 'ready', metadata: data }), '');
});

test('while the next image is late, the last one stays with its own date and credit, without warnings', () => {
  for (const imageOrigin of ['archive', 'remote'] as const) for (const error of ['not_published_yet', 'upstream_timeout', 'image_blocked', null]) {
    const data = metadata();
    Object.assign(data.channels.north, { imageOrigin, cacheState: error ? 'stale' : 'cached', error });
    const html = render({ status: 'ready', metadata: data });
    assert.match(html, /<img/);
    assert.match(html, /Data inscrita na imagem:<\/strong> 17\/03\/2024/);
    assert.match(html, /British Geological Survey © UKRI 2024/);
    assert.doesNotMatch(html, /indisponível|aguarda|verificação humana|não forneceu|text-amber-400">(?!Nota)/);
  }
});

test('missing verification/attribution or mismatched channel URL never embeds an image', () => {
  for (const invalid of [
    { credit: null }, { observedPeriod: null }, { sha256: 'invalid' }, { imageOrigin: null },
    { imageUrl: `/api/bgs/spectrograms/east/${'a'.repeat(64)}.jpg` },
    { imageUrl: 'https://untrusted.invalid/image.jpg' },
    { credit: 'British Geological Survey © UKRI 2031' },
  ]) {
    const data = metadata();
    Object.assign(data.channels.north, invalid);
    assert.doesNotMatch(render({ status: 'ready', metadata: data }), /spectrograms\/north\/|untrusted/);
  }
});

test('individual image-load failure does not erase metadata or disable the other channel', () => {
  const data = metadata();
  const north = render({ status: 'ready', metadata: data }, 'north', 'error');
  assert.match(north, /Não foi possível carregar a imagem deste canal/);
  assert.match(north, /17\/03\/2024/);
  assert.match(north, /British Geological Survey © UKRI 2024/);
  assert.doesNotMatch(north, /<img|original continua acessível|fonte continua acessível/);
  assert.ok(north.includes(`href="${data.channels.north.imageUrl}"`));
  assert.match(north, /Ampliar esta imagem/);
  assert.match(north, /Ver imagem na fonte BGS/);
  assert.match(render({ status: 'ready', metadata: data }, 'east'), /src="\/api\/bgs\/spectrograms\/east\//);
});

test('metadata request is bounded, makes one fetch without retry, and releases a failed response', async () => {
  let count = 0;
  let released = 0;
  const failing = (async (url, init) => {
    count++;
    assert.equal(url, '/api/bgs/spectrograms');
    assert.ok(init?.signal instanceof AbortSignal);
    return new Response(new ReadableStream({ cancel() { released++; } }), { status: 503 });
  }) as typeof fetch;
  await assert.rejects(fetchBgsSpectrograms(failing), /BGS metadata unavailable/);
  assert.equal(count, 1);
  assert.equal(released, 1);
  const good = (async () => new Response(JSON.stringify(metadata()), { status: 200 })) as typeof fetch;
  assert.equal((await fetchBgsSpectrograms(good)).channels.east.channel, 'east');
  const wrong = metadata();
  wrong.channels.north.channel = 'east';
  await assert.rejects(fetchBgsSpectrograms((async () => new Response(JSON.stringify(wrong))) as typeof fetch), /Invalid BGS metadata/);
});

