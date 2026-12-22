import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { siteDatabase } from './site-database';

export interface DailyCard {
  card_date: string; generated_at: string; card_path: string; share_path: string; thumb_path: string;
  details: {
    tomsk: { credit: string; axisLabel: string; observedAt: string; frequencies: Record<string, number | null> };
    bgs: { credit: string; observedDate: string };
  };
}
export type CardThumb = Pick<DailyCard, 'card_date' | 'thumb_path'>;
export const cardsPerPage = 30;

const freshFor = 5 * 60_000;
const retryAfter = 60_000;
const maxImages = 40; // cerca de 15 MB

/** Leitura dos cartões publicados no Supabase. Falhas devolvem o último valor lido, ou null. */
export function createDailyCards({ clientFactory = createClient, env = process.env, now = Date.now } = {}) {
  const { url, key } = siteDatabase(env);
  const enabled = env.PRERENDER !== 'true' && env.DATA_MODE === 'live' && Boolean(url && key);
  const client = enabled ? clientFactory(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

  const rows = new Map<string, { value: any; until: number }>();
  async function cached<T>(name: string, load: () => PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
    const entry = rows.get(name);
    if (entry && now() < entry.until) return entry.value;
    try {
      const { data, error } = await load();
      if (error) throw error;
      if (rows.size >= 500) rows.delete(rows.keys().next().value!);
      rows.set(name, { value: data, until: now() + freshFor });
      return data;
    } catch {
      console.warn('[Cartões] leitura indisponível');
      rows.set(name, { value: entry?.value ?? null, until: now() + retryAfter });
      return entry?.value ?? null;
    }
  }

  // As políticas do banco já escondem o que não está publicado; o filtro repete a regra aqui.
  const published = (columns: string) => client!.from('daily_cards').select(columns).eq('published', true);
  const images = new Map<string, Promise<Buffer | null>>();

  return {
    latest: async () => client && cached<DailyCard>('latest', () =>
      published('*').order('card_date', { ascending: false }).limit(1).maybeSingle() as any),
    byDate: async (date: string) => client && cached<DailyCard>(date, () =>
      published('*').eq('card_date', date).maybeSingle() as any),
    /** Uma página do arquivo, do mais novo ao mais antigo; pede um a mais para saber se há outra. */
    list: async (before?: string) => client && cached<CardThumb[]>(`list:${before ?? ''}`, () => {
      const query = published('card_date,thumb_path').order('card_date', { ascending: false }).limit(cardsPerPage + 1);
      return (before ? query.lt('card_date', before) : query) as any;
    }),
    /** Sem cache, para o disparo diário: true, false, ou null se o banco não respondeu. */
    exists: async (date: string): Promise<boolean | null> => {
      if (!client) return null;
      try {
        const { data, error } = await published('card_date').eq('card_date', date).maybeSingle();
        if (error) throw error;
        return Boolean(data);
      } catch {
        return null;
      }
    },
    /** Só chamar com um caminho vindo de um cartão publicado. */
    image: async (path: string): Promise<Buffer | null> => {
      if (!client) return null;
      let pending = images.get(path);
      if (!pending) {
        pending = (async () => {
          const { data, error } = await client.storage.from('cartoes').download(path);
          if (error || !data) return null;
          const bytes = Buffer.from(await data.arrayBuffer());
          return path.endsWith(`-${createHash('sha256').update(bytes).digest('hex')}.jpg`) ? bytes : null;
        })().catch(() => null);
        if (images.size >= maxImages) images.delete(images.keys().next().value!);
        images.set(path, pending);
        void pending.then(bytes => { if (!bytes) images.delete(path); });
      }
      return pending;
    },
  };
}
export type DailyCards = ReturnType<typeof createDailyCards>;
