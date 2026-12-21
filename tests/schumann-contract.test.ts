import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { schumannFromTomskChart } from '../server/services/schumann-contract';
import { getSchumannAvailability } from '../shared/schumann';
import { SchumannTimes } from '../src/components/SchumannTimes';
import { schumannStatus, sourceLabel } from '../src/utils/schumannState';
import { loadDashboardSources } from '../src/data/dashboardSources';
import { dataProvider } from '../src/data/dataProvider';

const queriedAt = '2026-12-21T12:14:00Z';
const reading = { timestamp: '2026-12-21T11:30:00.000Z', f1: 7.51, f2: 14.1, f3: 20.2 };

test('a complete reading names Tomsk, carries the chart time and is not an estimate', () => {
  const data = schumannFromTomskChart(reading, 'tomsk', queriedAt);
  assert.equal(data.availability, 'available');
  assert.equal(data.timestamp, reading.timestamp);
  assert.equal(data.timestamp_basis, 'chart_axis');
  assert.equal(data.collected_at, queriedAt);
  assert.equal(data.source, 'Tomsk State University, SOS-70');
  assert.equal(data.source_type, 'sos70_frequency_chart');
  assert.deepEqual([data.fundamental.frequency, data.mode2.frequency, data.mode3.frequency], [7.51, 14.1, 20.2]);
  assert.equal(data.is_historical, false);
  assert.ok(data.source_type!.length <= 50 && data.processing_method!.length <= 100 && data.quality.length <= 20, 'fits the existing database columns');
  assert.match(renderToStaticMarkup(createElement(SchumannTimes, { data, zone: 'UTC' })), /21\/12\/2026, 11:30:00 UTC/);
  assert.equal(sourceLabel(data.source_type), 'Tomsk State University, SOS-70');
  assert.match(sourceLabel('derived_spectrogram'), /serviço externo/);
});

test('missing modes stay empty; without F1 there is no reading and no time', () => {
  const partial = schumannFromTomskChart({ ...reading, f3: null }, 'tomsk', queriedAt);
  assert.equal(partial.availability, 'partial');
  assert.equal(partial.mode3.frequency, null);
  assert.match(schumannStatus(partial), /parcial/);
  const none = schumannFromTomskChart(null, 'tomsk', queriedAt);
  assert.equal(none.available, false);
  assert.equal(none.timestamp, null);
  assert.equal(none.availability_reason, 'no_valid_frequencies');
  assert.equal(renderToStaticMarkup(createElement(SchumannTimes, { data: none, zone: 'UTC' })), '');
  assert.equal(getSchumannAvailability([null, null, null]), 'unavailable');
});

test('a reading older than 24 hours is marked as the last one, not as recent', () => {
  const old = schumannFromTomskChart({ ...reading, timestamp: '2026-12-20T11:30:00.000Z' }, 'tomsk', queriedAt);
  assert.equal(old.is_historical, true);
  assert.match(schumannStatus(old), /Última leitura/);
});

test('a rejected Schumann request preserves independently returned NOAA data and vice versa', async () => {
  const geo = { currentKp: 0, recentKp: [], history: [], status: 'Calma', dataSource: 'isolated' };
  const solar = { solarFlux: null, sunspots: null, flares: null, status: 'isolated', dataSource: 'isolated', timestamp: null };
  const provider = { ...dataProvider, async getCurrentData() { throw new TypeError('isolated transport failure'); }, async getGeomagneticData() { return geo; }, async getSolarData() { return solar; } };
  const results = await loadDashboardSources(provider);
  assert.equal(results.current, null);
  assert.equal(results.geo, geo);
  assert.equal(results.solar, solar);
  const current = schumannFromTomskChart(reading, 'tomsk', queriedAt);
  const reverse = await loadDashboardSources({ ...provider, async getCurrentData() { return current; }, async getSolarData() { throw new Error('isolated NOAA failure'); } });
  assert.equal(reverse.current, current);
  assert.equal(reverse.geo, geo);
  assert.equal(reverse.solar, null);
});

