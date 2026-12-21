# F1, F2 e F3 de Tomsk (SOS-70)

O site lê as frequências do gráfico que a própria estação publica (`srf.jpg`, Tomsk State University, SOS-70): uma linha por modo, três dias, um ponto a cada 15 minutos. O leitor (`server/services/tomsk-frequencies.ts`) usa a posição da linha, a escala e as datas impressas na imagem. É mais preciso do que estimar o pico pelas cores do espectrograma, que foi o caminho da primeira prova de conceito.

A hora de cada leitura vem do eixo do gráfico (hora de Tomsk, UTC+7). Por isso ela é gravada com `timestamp_is_estimated = false`, `source_type = sos70_frequency_chart` e o nome do leitor em `processor`. Não há coluna nova no banco.

## Validação (21/12/2026)

**Contra os números oficiais.** A estação publicou o arquivo numérico de 28/03/2026; as médias de 15 minutos foram comparadas com a leitura da imagem do mesmo dia.

| Modo | Erro médio | 95% dos casos até | Maior erro | Pontos comparados | Não lidos |
| --- | --- | --- | --- | --- | --- |
| F1 | 0,006 Hz | 0,011 Hz | 0,091 Hz | 83 | 0 |
| F2 | 0,010 Hz | 0,024 Hz | 0,108 Hz | 76 | 7 |
| F3 | 0,014 Hz | 0,045 Hz | 0,079 Hz | 72 | 11 |

**Repetição.** 94 imagens (cópias públicas de janeiro a dezembro de 2026 e as dos últimos dias) foram lidas, sem nenhuma recusa indevida. O mesmo instante, lido em imagens diferentes, variou em média 0,002 Hz em F1, 0,005 Hz em F2 e 0,010 Hz em F3 (no máximo 0,06, 0,14 e 0,21 Hz).

**Valores típicos.**

| Modo | 5% abaixo de | Mediana | 5% acima de | Mínimo e máximo | Pontos lidos |
| --- | --- | --- | --- | --- | --- |
| F1 | 7,32 Hz | 7,80 Hz | 8,06 Hz | 7,20 a 8,70 Hz | 98% |
| F2 | 13,03 Hz | 13,90 Hz | 14,45 Hz | 12,61 a 15,37 Hz | 92% |
| F3 | 19,14 Hz | 19,98 Hz | 20,48 Hz | 18,23 a 21,69 Hz | 81% |

**Últimos dias (mediana por dia, UTC).**

| Dia | F1 | F2 | F3 |
| --- | --- | --- | --- |
| 19/12 | 7,67 Hz | 13,57 Hz | 20,07 Hz |
| 20/12 | 7,84 Hz | 13,92 Hz | 20,09 Hz |
| 21/12 (até 12h15) | 7,73 Hz | 13,77 Hz | 19,95 Hz |

**Contra a fonte anterior.** Só 5 leituras antigas têm gráfico do mesmo horário. A diferença média foi de 0,18 Hz em F1, 0,20 Hz em F2 e 0,26 Hz em F3. A amostra é pequena.

## Quando não há leitura

- F3, e às vezes F2, cruza outra linha ou some atrás dela: aquele ponto não é lido.
- O logotipo da estação cobre F1 entre cerca de 14h30 e 17h00 UTC. Nesse intervalo o site mostra a última leitura boa, com a hora dela, até cerca de três horas mais antiga.
- Escala, datas ou moldura ilegíveis, valor fora da faixa física do modo ou imagem de outro tamanho: nada é gravado nem mostrado.
- Se a estação mudar o desenho do gráfico, a leitura para e a coleta falha, em vez de inventar um número.

## Limites

O erro em relação aos números oficiais foi medido em um único dia, porque só um arquivo numérico estava disponível. O gráfico não traz intensidade calibrada, então o site não mostra mais "intensidade relativa", F4 nem F5, que vinham só da fonte anterior.
