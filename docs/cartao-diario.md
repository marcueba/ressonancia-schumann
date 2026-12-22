# Cartão diário

O cartão usa o que o site mostra no dia: as imagens do BGS, o espectrograma e as frequências F1 a F3 de Tomsk (SOS-70) e os dados solares e geomagnéticos da NOAA.

## Como roda

```sh
npm run card:daily -- --archive=/pasta-fora-do-repositorio
```

1. `coletar.mjs` lê as APIs públicas do site e guarda as respostas com hash e horário.
2. `edicao-do-dia.mjs` confere se o material é do dia: os dois canais do BGS com a data da véspera, leitura de Tomsk com no máximo seis horas e espectrograma com as datas que cobrem essa leitura (lidas da própria imagem).
3. `gerar.mjs` monta o cartão de 1080 × 1350 e a imagem de link de 1200 × 630; `gerar-compartilhamento.mjs` faz a miniatura.
4. `spectrograms.mjs` recusa a edição se a data, a leitura ou os créditos não baterem. As edições antigas continuam conferidas pelos hashes registrados.

Um valor que falta sai do cartão. Resultado no `report.json`:

| Estado | Significado | Código de saída |
| --- | --- | --- |
| `candidate` | cartão pronto | 0 |
| `unchanged` | nada novo desde a última edição | 0 |
| `waiting` | falta a imagem do BGS ou a leitura de Tomsk do dia; tentar mais tarde | 3 |
| `blocked` | erro a investigar; nada foi gerado | 2 |

## Disparo diário

Quem dispara o coletor e o cartão é o servidor do site, em `server/services/daily-dispatch.ts`, pelo `workflow_dispatch` do GitHub. A agenda do GitHub atrasa horas; o disparo começa em segundos.

| Hora (UTC) | O que faz |
| --- | --- |
| 11h00 | dispara `schumann-cron.yml`, para o cartão ter leitura de Tomsk com menos de 6 horas |
| 11h30 | dispara `card-daily.yml` com `publicar`; o workflow espera o material do dia por até 2 horas |
| 13h45 | confere, com a chave anon, se o cartão do dia está publicado; se não estiver e nada do cartão estiver rodando, dispara mais uma vez |

- **Sem disparo duplo:** antes de disparar, o servidor pergunta ao GitHub se já há execução desde o horário. Isso cobre reinício do servidor e mais de uma instância, que esperam até 90 s aleatórios antes de perguntar. Se mesmo assim sair um disparo a mais, o GitHub enfileira as execuções e o envio recusa um segundo cartão na mesma data.
- **Servidor reiniciado depois do horário:** roda na hora o que ficou para trás, até 25 min depois para o coletor e até 2 h depois para o cartão e a conferência.
- **Falha no pedido ao GitHub:** novas tentativas em 2 e 5 minutos; depois, `DISPARO FALHOU` no log do Render. A conferência das 13h45 é a segunda chance do dia.
- **Avisos:** o GitHub manda e-mail ao dono do token quando uma execução disparada falha. Uma falha só do Render (o pedido nem chega ao GitHub) aparece só no log; a reserva abaixo cobre esse caso.
- **Token:** `GITHUB_DISPATCH_TOKEN`, só nas variáveis do Render. Sem ele o site funciona normal e não dispara. Ele nunca é registrado em log.

A agenda própria de `card-daily.yml`, às 14h30 UTC, é a **reserva** e está **desligada**. Ligada, ela primeiro abre `/cartao/AAAA-MM-DD` do dia no site e, se a página existir, termina sem gerar nada. Para ligar, é preciso autorização do responsável e tirar o comentário das linhas `schedule`.

O workflow guarda o cartão por 14 dias como artefato do GitHub e, na agenda ou com a opção `publicar`, envia-o ao Supabase: veja [cartao-supabase.md](cartao-supabase.md).

### Dia sem material novo

Sem a imagem do BGS do dia anterior ou sem leitura de Tomsk recente, o workflow tenta a cada 15 minutos por 2 horas e então falha: não há cartão nesse dia, e o GitHub avisa por e-mail. O site segue mostrando o último cartão em `/cartao`; `/cartoes` fica sem aquele dia. Se nada mudou desde a última edição, termina sem cartão e sem erro.

## Créditos

Todo cartão traz "Tomsk State University, SOS-70" e "British Geological Survey © UKRI [ano da imagem] · Uso não comercial". Uso comercial exige outra autorização.

## Fonte

O cartão usa a Mulish, embutida em `scripts/card/fonte` (licença OFL em `OFL.txt`), para sair igual no Mac e no Linux. Se ela não carregar, ou se um texto passar da área, a geração para e o motivo exato aparece no log e no `detail` do `report.json`.
