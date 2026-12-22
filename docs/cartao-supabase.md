# Cartão diário no Supabase

O GitHub Actions gera o cartão, envia três JPEG ao bucket privado `cartoes` (cartão de 1080 × 1350, imagem de link de 1200 × 630 e miniatura) e, por último, grava uma linha em `daily_cards`. O site lê essa tabela: não há commit nem deploy por dia. Se um envio falhar, nada muda no site.

- `/cartao`: leva ao cartão mais recente.
- `/cartao/AAAA-MM-DD`: página do dia, com download e link para compartilhar.
- `/cartoes`: arquivo dos anteriores.
- `/cartao/<id>`: edições antigas, que vão no pacote do site. A última delas é usada se o Supabase não responder ou ainda não tiver cartão.

## Permissões

A migração `migrations/003_daily_cards.sql` cria o bucket e a tabela. O público lê só linhas e imagens com `published = true` e não grava nada. O envio usa a chave de serviço, que fica nos segredos do GitHub Actions; `scripts/card/publicar.mjs` recusa gravar em produção fora dele. O servidor do site só lê, com a chave anon (`SUPABASE_ANON_KEY`), e não precisa da chave de serviço.

## Tirar um cartão do ar

```sql
update public.daily_cards set published = false where card_date = 'AAAA-MM-DD';
```

O site deixa de mostrar em até cinco minutos. Quem já abriu a imagem pode vê-la no próprio navegador por até um dia, e redes sociais guardam cópias próprias. Para voltar, use `true`.

## Envio

Um dia já publicado não é trocado. Em `card-daily.yml`, a execução manual só publica na `main` e com a opção `publicar` marcada. Nos outros casos é teste: gera o cartão e os três JPEG, guarda tudo como artefato e não usa o Supabase. O disparo diário vem do servidor do site, que só tem o token do GitHub, nunca a chave de serviço: veja [cartao-diario.md](cartao-diario.md). A agenda de reserva, às 14h30 UTC, está ligada.
