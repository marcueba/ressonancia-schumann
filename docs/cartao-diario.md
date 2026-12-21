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

## Agenda

`.github/workflows/card-daily.yml` está pronto e **desligado**. Horário previsto: 11h30 UTC (8h30 em Brasília), com novas tentativas a cada 15 minutos por duas horas. Para ligar, é preciso autorização do responsável e tirar o comentário das linhas `schedule`. O workflow guarda o cartão por 14 dias como artefato do GitHub e, na agenda ou com a opção `publicar`, envia-o ao Supabase: veja [cartao-supabase.md](cartao-supabase.md).

## Créditos

Todo cartão traz "Tomsk State University, SOS-70" e "British Geological Survey © UKRI [ano da imagem] · Uso não comercial". Uso comercial exige outra autorização.

## Fonte

O cartão usa a Mulish, embutida em `scripts/card/fonte` (licença OFL em `OFL.txt`), para sair igual no Mac e no Linux. Se ela não carregar, ou se um texto passar da área, a geração para e o motivo exato aparece no log e no `detail` do `report.json`.
