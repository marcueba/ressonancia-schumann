import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardDate, createDailyDispatch, dispatchRepository, maxJitter, plan, retryDelays } from '../server/services/daily-dispatch';

const token = 'github_pat_TESTE_nao_e_real_123';
const env = { DATA_MODE: 'live', GITHUB_DISPATCH_TOKEN: token } as NodeJS.ProcessEnv;
const at = (time: string) => Date.parse(`2026-12-22T${time}:00Z`);
const minute = 60_000;

/** GitHub simulado: lista execuções e aceita disparos, com falhas programáveis. */
function fakeGithub(clock: { now: number }) {
  const state = {
    runs: [] as { workflow: string; branch: string; status: string; created_at: string; event: string }[],
    requests: [] as { method: string; url: string; headers: Record<string, string>; body?: any }[],
    failPosts: 0, failLists: 0, postStatus: 502, swallowAccepted: false,
  };
  const fetch = async (url: string, init: any = {}) => {
    const method = init.method ?? 'GET';
    state.requests.push({ method, url, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const path = new URL(url).pathname, query = new URL(url).searchParams;
    assert.ok(path.startsWith(`/repos/${dispatchRepository}/actions/workflows/`), url);
    const workflow = path.split('/')[6];
    if (method === 'POST') {
      if (state.failPosts > 0) {
        state.failPosts--;
        // Um pedido que o GitHub aceitou, mas cuja resposta se perdeu.
        if (state.swallowAccepted) state.runs.push({ workflow, branch: 'main', status: 'queued', created_at: new Date(clock.now).toISOString(), event: 'workflow_dispatch' });
        return { ok: false, status: state.postStatus, json: async () => ({ message: 'erro' }) };
      }
      state.runs.push({ workflow, branch: 'main', status: 'queued', created_at: new Date(clock.now).toISOString(), event: 'workflow_dispatch' });
      return { ok: true, status: 204, json: async () => null };
    }
    if (state.failLists > 0) { state.failLists--; return { ok: false, status: 503, json: async () => ({}) }; }
    const since = query.get('created')?.replace('>=', '');
    const runs = state.runs.filter(run => run.workflow === workflow
      && (!query.get('branch') || run.branch === query.get('branch'))
      && (!query.get('status') || run.status === query.get('status'))
      && (!since || run.created_at >= since));
    return { ok: true, status: 200, json: async () => ({ total_count: runs.length, workflow_runs: runs }) };
  };
  return { state, fetch };
}

function setup({ exists = async (_date: string): Promise<boolean | null> => false, now = at('11:30') } = {}) {
  const clock = { now };
  const github = fakeGithub(clock);
  const logs: string[] = [], sleeps: number[] = [], checked: string[] = [];
  const dispatcher = createDailyDispatch({
    env, fetch: github.fetch as any, now: () => clock.now, random: () => 0.5,
    cardExists: async date => { checked.push(date); return exists(date); },
    log: { info: message => logs.push(message), error: message => logs.push(`ERRO ${message}`) },
    sleep: async ms => { sleeps.push(ms); clock.now += ms; },
  });
  const posts = () => github.state.requests.filter(request => request.method === 'POST');
  return { clock, github, logs, sleeps, checked, dispatcher, posts };
}

test('plano: cada horário hoje, ou já se o servidor subiu dentro da tolerância, ou amanhã', () => {
  const view = (time: string) => Object.fromEntries(plan(at(time)).map(({ slot, at: due, delay }) =>
    [slot.id, `${new Date(due).toISOString().slice(5, 16)} +${delay / minute}min`]));
  assert.deepEqual(view('10:00'), { coletor: '12-22T11:00 +60min', cartao: '12-22T11:30 +90min', conferencia: '12-22T13:45 +225min' });
  assert.deepEqual(view('11:20'), { coletor: '12-22T11:00 +0min', cartao: '12-22T11:30 +10min', conferencia: '12-22T13:45 +145min' });
  assert.deepEqual(view('11:40'), { coletor: '12-23T11:00 +1400min', cartao: '12-22T11:30 +0min', conferencia: '12-22T13:45 +125min' });
  assert.deepEqual(view('13:31'), { coletor: '12-23T11:00 +1289min', cartao: '12-23T11:30 +1319min', conferencia: '12-22T13:45 +14min' });
  assert.deepEqual(view('15:46'), { coletor: '12-23T11:00 +1154min', cartao: '12-23T11:30 +1184min', conferencia: '12-23T13:45 +1319min' });
});

test('data do cartão é o dia de Brasília', () => {
  assert.equal(cardDate(at('13:45')), '2026-12-22');
  assert.equal(cardDate(at('02:00')), '2026-12-21');
});

test('sem o token o site segue normal e nada é agendado nem chamado', () => {
  for (const variables of [{ DATA_MODE: 'live' }, { DATA_MODE: 'live', GITHUB_DISPATCH_TOKEN: '  ' }, { ...env, PRERENDER: 'true' }, { GITHUB_DISPATCH_TOKEN: token }]) {
    const timers: number[] = [];
    let calls = 0;
    const dispatcher = createDailyDispatch({ env: variables as any, fetch: async () => { calls++; throw new Error('não deveria'); },
      setTimer: (_run, ms) => timers.push(ms), log: { info() {}, error() {} } });
    assert.equal(dispatcher.enabled, false);
    assert.equal(dispatcher.start(), false);
    assert.deepEqual([timers.length, calls], [0, 0]);
  }
});

test('11h00 dispara o coletor e 11h30 o cartão com publicar, na main, com o token só no cabeçalho', async () => {
  const { dispatcher, posts, github, logs } = setup({ now: at('11:00') });
  assert.equal(await dispatcher.runSlot('coletor', at('11:00')), 'dispatched');
  assert.equal(await dispatcher.runSlot('cartao', at('11:30')), 'dispatched');
  assert.deepEqual(posts().map(({ url, body }) => [url.replace(/.*workflows\//, ''), body]), [
    ['schumann-cron.yml/dispatches', { ref: 'main' }],
    ['card-daily.yml/dispatches', { ref: 'main', inputs: { publicar: 'true' } }],
  ]);
  for (const request of github.state.requests) {
    assert.equal(request.headers.Authorization, `Bearer ${token}`);
    assert.ok(request.url.startsWith(`https://api.github.com/repos/${dispatchRepository}/`));
    assert.ok(!request.url.includes(token));
  }
  assert.ok(logs.some(line => line.includes('card-daily.yml disparado')));
});

test('reinício ou segunda instância: não dispara de novo o que já rodou desde o horário', async () => {
  const first = setup({ now: at('11:31') });
  assert.equal(await first.dispatcher.runSlot('cartao', at('11:30')), 'dispatched');
  // Outra instância (ou o servidor reiniciado) com o mesmo GitHub, um pouco depois.
  const second = createDailyDispatch({ env, fetch: first.github.fetch as any, now: () => at('11:32'), log: { info() {}, error() {} }, sleep: async () => {} });
  assert.equal(await second.runSlot('cartao', at('11:30')), 'already');
  assert.equal(first.posts().length, 1);
  // A execução de ontem não conta como a de hoje.
  first.github.state.runs = [{ workflow: 'schumann-cron.yml', branch: 'main', status: 'completed', created_at: new Date(at('11:00') - 86_400_000).toISOString(), event: 'workflow_dispatch' }];
  assert.equal(await second.runSlot('coletor', at('11:00')), 'dispatched');
});

test('falha no disparo: tenta de novo em 2 e 5 minutos; se o primeiro pedido chegou, não repete', async () => {
  const retry = setup();
  retry.github.state.failPosts = 2;
  assert.equal(await retry.dispatcher.runSlot('cartao', at('11:30')), 'dispatched');
  assert.deepEqual(retry.sleeps, retryDelays);
  assert.equal(retry.posts().length, 3);
  assert.equal(retry.github.state.runs.length, 1);

  const lost = setup();
  Object.assign(lost.github.state, { failPosts: 1, swallowAccepted: true });
  assert.equal(await lost.dispatcher.runSlot('cartao', at('11:30')), 'already');
  assert.equal(lost.posts().length, 1);
});

test('três falhas: desiste no dia com aviso no log, sem o token em nenhuma linha', async () => {
  const { dispatcher, github, logs } = setup();
  Object.assign(github.state, { failPosts: 3, postStatus: 401 });
  assert.equal(await dispatcher.runSlot('cartao', at('11:30')), 'failed');
  assert.ok(logs.some(line => line.startsWith('ERRO') && line.includes('DISPARO FALHOU') && line.includes('HTTP 401')));
  assert.ok(logs.every(line => !line.includes(token) && !line.includes('github_pat')));

  // Sem resposta nenhuma (rede fora): a mensagem original do erro não vai para o log.
  const offline = createDailyDispatch({ env, now: () => at('11:30'), sleep: async () => {},
    fetch: async (url: string) => { throw new Error(`falhou ${url} Bearer ${token}`); },
    log: { info: line => logs.push(line), error: line => logs.push(line) } });
  assert.equal(await offline.runSlot('coletor', at('11:00')), 'failed');
  assert.ok(logs.some(line => line.includes('sem resposta')));
  assert.ok(logs.every(line => !line.includes(token)));
});

test('13h45: cartão publicado, nada a fazer', async () => {
  const { dispatcher, github, checked } = setup({ now: at('13:45'), exists: async () => true });
  assert.equal(await dispatcher.runSlot('conferencia', at('13:45')), 'published');
  assert.deepEqual(checked, ['2026-12-22']);
  assert.equal(github.state.requests.length, 0);
});

test('13h45: cartão ausente com execução em andamento, espera', async () => {
  const { dispatcher, github, posts } = setup({ now: at('13:45') });
  github.state.runs.push({ workflow: 'card-daily.yml', branch: 'main', status: 'in_progress', created_at: new Date(at('11:30')).toISOString(), event: 'workflow_dispatch' });
  assert.equal(await dispatcher.runSlot('conferencia', at('13:45')), 'running');
  assert.equal(posts().length, 0);
});

test('13h45: cartão ausente (ou banco sem resposta) e nada rodando, dispara uma vez só', async () => {
  for (const exists of [async () => false, async () => null, async () => { throw new Error('banco'); }]) {
    const { dispatcher, github, posts, logs } = setup({ now: at('13:45'), exists: exists as any });
    github.state.runs.push({ workflow: 'card-daily.yml', branch: 'main', status: 'completed', created_at: new Date(at('11:30')).toISOString(), event: 'workflow_dispatch' });
    assert.equal(await dispatcher.runSlot('conferencia', at('13:45')), 'dispatched');
    assert.equal(await dispatcher.runSlot('conferencia', at('13:45')), 'running'); // a execução nova já está na fila
    assert.deepEqual(posts().map(request => request.body), [{ ref: 'main', inputs: { publicar: 'true' } }]);
    assert.ok(logs.some(line => line.startsWith('ERRO') && line.includes('nova tentativa')));
  }
});

test('13h45: GitHub sem resposta na consulta de execuções, ainda tenta disparar', async () => {
  const { dispatcher, github, posts } = setup({ now: at('13:45') });
  github.state.failLists = 1; // só a primeira consulta falha
  assert.equal(await dispatcher.runSlot('conferencia', at('13:45')), 'dispatched');
  assert.equal(posts().length, 1);
});

test('agenda: espera até o horário mais um intervalo aleatório, e depois remarca para o dia seguinte', async () => {
  const clock = { now: at('10:00') };
  const github = fakeGithub(clock);
  const timers: { run: () => Promise<void>; ms: number }[] = [];
  const dispatcher = createDailyDispatch({ env, fetch: github.fetch as any, now: () => clock.now, random: () => 0.999,
    cardExists: async () => true, sleep: async () => {}, log: { info() {}, error() {} },
    setTimer: (run: any, ms) => timers.push({ run, ms }) });
  assert.equal(dispatcher.start(), true);
  const jitter = Math.floor(0.999 * maxJitter);
  assert.deepEqual(timers.map(timer => timer.ms), [60, 90, 225].map(minutes => minutes * minute + jitter));

  clock.now = at('11:01');
  await timers[0].run();
  assert.equal(github.state.runs.length, 1);
  assert.equal(timers.length, 4);
  // O coletor de amanhã: 11h00 do dia 23, contado a partir de agora.
  assert.equal(timers[3].ms, at('11:00') + 86_400_000 - clock.now + jitter);
});
