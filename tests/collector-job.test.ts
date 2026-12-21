import test from 'node:test';
import assert from 'node:assert/strict';
import { exitCodeFor, MAX_HOURS_WITHOUT_NEW_READING } from '../server/jobs/collect-exit';

test('O job só termina com sucesso quando grava ou quando a última leitura é recente', () => {
  assert.equal(exitCodeFor('persisted', null), 0);
  assert.equal(exitCodeFor('already_exists', 1), 0);
  assert.equal(exitCodeFor('already_exists', MAX_HOURS_WITHOUT_NEW_READING + 0.1), 1, 'leitura repetida há muito tempo é falha');
  assert.equal(exitCodeFor('already_exists', null), 1, 'sem conseguir ler o banco, não há como afirmar que está em dia');
  assert.equal(exitCodeFor('no_valid_observation', null), 1, 'nada gravado é falha');
  assert.equal(exitCodeFor('error', null), 1);
});
