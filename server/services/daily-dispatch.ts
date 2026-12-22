/**
 * Disparo diário: o servidor do site pede ao GitHub Actions que rode o coletor
 * e o cartão na hora certa (workflow_dispatch), sem depender dos atrasos da
 * agenda do GitHub. O servidor só dispara: quem grava no Supabase continua
 * sendo o GitHub Actions, com a chave de serviço guardada lá.
 *
 * Horários (UTC):
 *   11h00  coletor (schumann-cron.yml), para haver leitura de Tomsk recente;
 *   11h30  cartão (card-daily.yml, publicar = true);
 *   13h45  conferência: sem cartão do dia e sem execução em andamento,
 *          dispara o cartão mais uma vez.
 *
 * Disparo duplo: antes de disparar, pergunta ao GitHub se já existe execução
 * desde o horário. É isso que protege contra reinício do servidor e contra
 * mais de uma instância (cada uma espera um intervalo aleatório antes de
 * perguntar). Se ainda assim sair um disparo a mais, o GitHub enfileira as
 * execuções (concurrency) e o envio recusa um segundo cartão na mesma data.
 *
 * Sem GITHUB_DISPATCH_TOKEN nada é agendado e o site funciona normal.
 * O token nunca vai para log nem para mensagem de erro.
 */

export const dispatchRepository = 'marcueba/ressonancia-schumann';
const api = 'https://api.github.com';
const minute = 60_000;

export type SlotId = 'coletor' | 'cartao' | 'conferencia';
interface Slot { id: SlotId; hour: number; minute: number; workflow: string; inputs?: Record<string, string>; graceMinutes: number }

export const dispatchSlots: Slot[] = [
  { id: 'coletor', hour: 11, minute: 0, workflow: 'schumann-cron.yml', graceMinutes: 25 },
  { id: 'cartao', hour: 11, minute: 30, workflow: 'card-daily.yml', inputs: { publicar: 'true' }, graceMinutes: 120 },
  { id: 'conferencia', hour: 13, minute: 45, workflow: 'card-daily.yml', inputs: { publicar: 'true' }, graceMinutes: 120 },
];

/** Novas tentativas quando o GitHub não aceita o pedido: 2 e 5 minutos depois. */
export const retryDelays = [2 * minute, 5 * minute];
/** Espera aleatória antes de cada horário, para duas instâncias não perguntarem ao mesmo tempo. */
export const maxJitter = 90_000;

/** Data do cartão: a mesma regra do gerador, dia civil de Brasília. */
export const cardDate = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(at);
const slotTime = (slot: Slot, at: number) => {
  const day = new Date(at);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), slot.hour, slot.minute);
};

/**
 * O que fazer a partir de agora: cada horário de hoje que ainda não passou da
 * tolerância (rodar já, se o servidor subiu atrasado) ou o de amanhã.
 */
export function plan(at: number) {
  return dispatchSlots.map(slot => {
    const today = slotTime(slot, at);
    const due = at <= today + slot.graceMinutes * minute ? today : today + 24 * 60 * minute;
    return { slot, at: due, delay: Math.max(0, due - at) };
  });
}

type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
interface Options {
  env?: NodeJS.ProcessEnv;
  fetch?: Fetch;
  now?: () => number;
  random?: () => number;
  /** true, false, ou null quando não foi possível conferir. */
  cardExists?: (date: string) => Promise<boolean | null>;
  log?: { info(message: string): void; error(message: string): void };
  sleep?: (ms: number) => Promise<void>;
  setTimer?: (run: () => void, ms: number) => { unref?(): void } | unknown;
}

class GithubError extends Error {
  constructor(readonly status: number) { super(`GitHub respondeu ${status}`); }
}

export function createDailyDispatch({
  env = process.env, fetch: request = globalThis.fetch as unknown as Fetch, now = Date.now, random = Math.random,
  cardExists = async () => null, log = { info: console.log, error: console.error },
  sleep = ms => new Promise(done => setTimeout(done, ms).unref()),
  setTimer = (run, ms) => setTimeout(run, ms).unref(),
}: Options = {}) {
  const token = env.GITHUB_DISPATCH_TOKEN?.trim() ?? '';
  const enabled = Boolean(token) && env.DATA_MODE === 'live' && env.PRERENDER !== 'true';
  const say = (message: string) => log.info(`[Disparo diário] ${message}`);
  const warn = (message: string) => log.error(`[Disparo diário] ${message}`);

  async function github(path: string, init: { method?: string; body?: unknown } = {}) {
    let response;
    try {
      response = await request(`${api}/repos/${dispatchRepository}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ressonancia-schumann-disparo',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new GithubError(0); // sem a mensagem original: não arriscar nada da requisição no log
    }
    if (!response.ok) throw new GithubError(response.status);
    return response.status === 204 ? null : response.json().catch(() => null);
  }

  const runs = async (workflow: string, query: string) =>
    ((await github(`/actions/workflows/${workflow}/runs?per_page=20&${query}`))?.workflow_runs ?? []) as { status: string; created_at: string; event: string }[];
  /** Já existe execução deste workflow na main criada desde o horário? */
  const dispatchedSince = async (workflow: string, since: number) =>
    (await runs(workflow, `branch=main&created=${encodeURIComponent(`>=${new Date(since - 2 * minute).toISOString()}`)}`)).length > 0;
  /** Execução do cartão na fila ou rodando, de qualquer origem. */
  const cardRunning = async () => {
    for (const status of ['in_progress', 'queued', 'waiting', 'pending']) if ((await runs('card-daily.yml', `status=${status}`)).length) return true;
    return false;
  };

  /** Dispara uma vez, com até duas novas tentativas; antes de cada uma, confere se o pedido anterior não chegou. */
  async function dispatch(slot: Slot, since: number) {
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        if (await dispatchedSince(slot.workflow, since)) {
          say(`${slot.id}: já existe execução desde ${new Date(since).toISOString().slice(11, 16)} UTC; nada a fazer.`);
          return 'already';
        }
        await github(`/actions/workflows/${slot.workflow}/dispatches`, { method: 'POST', body: { ref: 'main', ...(slot.inputs ? { inputs: slot.inputs } : {}) } });
        say(`${slot.id}: ${slot.workflow} disparado.`);
        return 'dispatched';
      } catch (error) {
        const status = error instanceof GithubError ? error.status : 0;
        const last = attempt === retryDelays.length;
        warn(`${slot.id}: o GitHub não aceitou o disparo (${status ? `HTTP ${status}` : 'sem resposta'}).${last ? ' DISPARO FALHOU: sem novas tentativas hoje.' : ` Nova tentativa em ${retryDelays[attempt] / minute} min.`}`);
        if (last) return 'failed';
        await sleep(retryDelays[attempt]);
      }
    }
    return 'failed';
  }

  /** Um horário de um dia. `since` é o horário marcado, não a hora em que rodou. */
  async function runSlot(id: SlotId, since: number) {
    const slot = dispatchSlots.find(entry => entry.id === id)!;
    if (slot.id !== 'conferencia') return dispatch(slot, since);

    const date = cardDate(since);
    const exists = await cardExists(date).catch(() => null);
    if (exists) {
      say(`conferência: cartão de ${date} publicado.`);
      return 'published';
    }
    try {
      if (await cardRunning()) {
        say(`conferência: cartão de ${date} ainda não saiu, mas há execução em andamento; sem novo disparo.`);
        return 'running';
      }
    } catch (error) {
      warn(`conferência: não foi possível consultar o GitHub (${error instanceof GithubError && error.status ? `HTTP ${error.status}` : 'sem resposta'}).`);
    }
    warn(`conferência: cartão de ${date} ${exists === false ? 'não está no site' : 'não pôde ser conferido'}; nova tentativa.`);
    return dispatch(slot, since);
  }

  function schedule(slot: Slot, at: number) {
    const wait = Math.max(0, at - now()) + Math.floor(random() * maxJitter);
    setTimer(async () => {
      try { await runSlot(slot.id, at); }
      catch { warn(`${slot.id}: erro inesperado.`); }
      // O próximo: o mesmo horário no dia seguinte.
      schedule(slot, plan(Math.max(now(), at + slot.graceMinutes * minute + 1)).find(next => next.slot.id === slot.id)!.at);
    }, wait);
  }

  return {
    enabled,
    runSlot,
    start() {
      if (!enabled) {
        if (env.DATA_MODE === 'live' && env.PRERENDER !== 'true') say('desligado: GITHUB_DISPATCH_TOKEN não configurado.');
        return false;
      }
      for (const entry of plan(now())) schedule(entry.slot, entry.at);
      say(`ligado: coletor 11h00, cartão 11h30 e conferência 13h45 UTC (${dispatchRepository}).`);
      return true;
    },
  };
}
