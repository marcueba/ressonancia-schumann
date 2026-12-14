# SCHUMANN · Fase 1 do cartão diário

A Fase 1 prepara edições privadas para revisão. A origem do cartão público, o coletor ELF, os agendamentos existentes e o Health Check Path ficam fora do procedimento. O executor usa os templates do cartão, as APIs públicas do SCHUMANN e o navegador da máquina que roda a tarefa.

## Executar e conferir

Use Node compatível com o projeto, a instalação congelada e o Chrome ou Chromium já previsto no gerador. Escolha uma pasta dedicada fora de checkouts e das raízes estáticas. Use permissão 0700 para a raiz. Novas pastas de edição também são criadas com 0700 em sistemas POSIX. Confira as permissões de edições de ensaios anteriores antes de reutilizá-las. Aponte para a pasta da captura Tomsk revisada, com o JPEG e seu recibo de coleta.

```sh
node scripts/card/daily.mjs \
  --archive=/fora-do-repo \
  --tomsk=/captura-revisada
```

Sem `--samples`, a rotina consulta uma vez as APIs públicas solar e geomagnética do SCHUMANN. Para reprodução ou simulação sem novas consultas, forneça as respostas capturadas e preservadas com seus metadados. Use um instante ISO com fuso em `--as-of`, compatível com a coleta e as observações da amostra.

```sh
node scripts/card/daily.mjs \
  --archive=/fora-do-repo \
  --tomsk=/captura-revisada \
  --samples=/amostras \
  --as-of=2026-12-08T01:53:06.259Z
```

A data do slot em `America/Sao_Paulo` determina a pasta privada `YYYY-MM-DD`. Confira o `report.json` na pasta do slot concluído ou em `attempt-YYYY-MM-DD-…` para cada tentativa bloqueada ou sem observação nova. Confira o estado informado, a proveniência e os hashes das imagens quando houver uma candidata. O cartão vertical tem 1080 × 1350 px e a imagem Open Graph tem 1200 × 630 px. Aprove a candidata examinando os dois formatos, com atenção a eixos, créditos, datas, frescor e distinção entre consulta, observação e geração.

- `candidate` indica uma edição disponível para revisão privada.
- `blocked` indica um impedimento registrado. Confira a causa no relatório e preserve o último material verificado.
- `unchanged` indica observações já vistas. Uma tentativa nova pode voltar a consultar depois. Um slot concluído é devolvido como `candidate` com `reused: true` após conferir os arquivos, a proveniência das imagens e os marcadores NOAA. Se um relatório ou arquivo anterior estiver inválido, preserve o material e investigue antes de retomar. A rotina bloqueia a tentativa em vez de descartar os marcadores ou gerar uma nova edição com a mesma observação. Use entradas isoladas para avaliar uma falha.

Conserve a captura SOS-70 revisada e seu hash. A autorização para o site e o cartão com atribuição foi reportada pelo responsável. O eixo do JPEG documenta o período mostrado. O horário observacional segue desconhecido. Os dois canais BGS são cópias arquivadas com data e hashes verificados e crédito British Geological Survey © UKRI 2026, sob uso não comercial. Os painéis NOAA registram os horários próprios de cada produto. A amplitude ELF está fora do cartão.

## Ensaio de sete dias

O teste automatizado `tests/card-daily-run.test.ts` percorre sete slots simulados com entradas isoladas. Primeiro, simule em diretório descartável com amostras previamente revisadas. Cubra dados recentes, antigos, parciais ou indisponíveis, JPEG divergente, execução repetida e interrupção. Conserve os relatórios e confirme que nenhum arquivo chega ao arquivo público. Resultados sintéticos pertencem exclusivamente ao ensaio.

Mediante aprovação separada, execute sete dias completos em modo silencioso. O horário proposto para a candidata diária é **07h00 em America/Sao_Paulo**, equivalente a 10h00 UTC sob o deslocamento vigente. Guarde a data editorial, o horário previsto e o horário real. O agendador do GitHub Actions aceita `timezone: America/Sao_Paulo`. Em um executor que só use UTC, reconfirme a conversão se a regra de fuso mudar. A referência é sete slots, com suas candidatas, bloqueios ou reutilizações, sem preencher dias perdidos.

O monitor científico pode rodar como tarefa independente uma vez por hora, fora do início da hora, mediante a mesma aprovação operacional. Reutilize os limiares, o relatório e o checkpoint do executor. Mantenha disponíveis os sinais de cadência, disponibilidade da aplicação e frescor científico, com saídas separadas. O coletor ELF existente executa em agenda própria. Encerramento bem-sucedido pode significar ausência de observação válida. Examine o motivo e a duração de cada falha, a recuperação e o efeito sobre os sete slots. Mantenha notificações desligadas e confirme a configuração de notificações nativas do provedor.

O encerramento do piloto exige um balanço dos sete slots, dias perdidos ou bloqueados, horários observacionais, consumo de recursos, estabilidade dos hashes e recuperação. Qualquer promoção de uma edição ao site requer revisão e autorização próprias.

## Hospedagem futura

| Opção | Condições e custos |
| --- | --- |
| GitHub Actions | Runner padrão é gratuito em repositório público. Uma edição privada precisa de destino de artefatos privado, com custo condicionado ao plano e à retenção. O cron roda na branch padrão, pode atrasar ou perder disparos e é desativado após 60 dias de inatividade em repositório público. Um executor separado evita tocar a branch acompanhada pelo Render. [Agendamentos](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [Cobrança](https://docs.github.com/en/billing/concepts/product-billing/github-actions) |
| Render Cron | Agenda em UTC e execução serial por serviço. O custo é proporcional ao tempo de execução, com mínimo de US$ 1 por mês por job. O job não acessa disco persistente e precisa de armazenamento privado externo para relatórios e imagens. [Render Cron](https://render.com/docs/cronjobs) |

Para o ensaio futuro, prefira execução isolada com uma instância por vez, limite de duração e retenção recomendada de 14 dias. Use permissões mínimas, preserve hashes e relatórios para replay e mantenha os JPEGs e os PNGs de revisão fora de logs e de artefatos públicos. A aprovação para ativar a agenda deve registrar o provedor, o orçamento, o destino privado, o instante de início e como pausar o executor. A Fase 1 termina com a revisão local, antes de agendamento, publicação ou deploy.

A edição atual ocupa cerca de 2,07 MB nos três arquivos de imagem. A 30 edições, são cerca de 62 MB. Limite a retenção da caixa privada do piloto e preserve os arquivos já publicados. Uma mudança de estratégia para retenção durável deve preceder o crescimento contínuo do arquivo Git. O trabalho dentro do PR usa o CI existente e não carrega o cartão da simulação para artefatos públicos.
