/** Banco do site: só leitura, com a chave pública (anon). A chave de serviço fica no GitHub Actions. */
export function siteDatabase(env: NodeJS.ProcessEnv) {
  const target = env.VITE_SUPABASE_URL || env.SUPABASE_URL || '';
  return {
    url: target && !target.startsWith('http') ? `https://${target}.supabase.co` : target,
    key: env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '',
  };
}
