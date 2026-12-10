# Fase 1B · Piloto operacional privado de cartões

## Arquitetura e armazenamento

O workflow `.github/workflows/card-private-pilot.yml` só tem disparo manual. O job exige um repositório **privado, independente** do repositório do site, sua branch padrão e três confirmações operacionais. Ele verifica novamente a visibilidade pela API antes da recuperação e antes de entregar o pacote ao upload. Usa um runner Linux hospedado, o token efêmero com `contents: read` e `actions: read`, e nenhuma credencial do serviço web ou do coletor ELF.

A rotina separa recuperação do checkpoint, entrada verificada, execução da Fase 1, validação dos arquivos e retenção. O pacote diário contém o relatório e, se houver nova candidata, o manifesto, os hashes, o vertical, o Open Graph e sua variante de compartilhamento. Em dias sem candidata nova, o checkpoint guarda a referência à edição anterior, sem duplicar suas imagens ou renovar sua retenção. Nenhuma candidata alimenta o ponteiro do site. GitHub só recebe esse pacote no repositório privado. Pessoas autenticadas com leitura desse repositório podem baixar os artefatos, portanto limite os colaboradores e preserve a visibilidade privada enquanto houver material. [Acesso a artefatos](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

| Opção | Controle e persistência | Custo e decisão |
| --- | --- | --- |
| Actions em repositório público | Leitores autenticados podem baixar os artefatos. | Inadequado mesmo com retenção curta. |
| Actions em repositório privado dedicado | Artefato imutável por dia, 14 dias nativos e controle por acesso ao repositório. A captura de entrada usa dois anexos privados removíveis, fora do histórico Git. | **Preferido.** Reaproveita a conta e a ferramenta existentes. Depende de provisionar um repositório privado e verificar a franquia. |
| Supabase Storage privado | Bucket privado com RLS também na leitura. Uma identidade dedicada pode ser limitada ao bucket e aos caminhos do piloto. | Free anuncia 1 GB em Storage. Exige bucket, políticas, identidade e remoção por idade a serem aprovados separadamente. O piloto não precisa de tabelas nem de credencial de serviço. |
| Render | O sistema de arquivos padrão é efêmero. Disco persistente é exclusivo de um serviço e indisponível no Cron. | O Cron tem mínimo de US$ 1 por mês. Um disco altera o serviço atual e não liga seu armazenamento ao job. |

Fontes de controle e preços: [GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions) · [Buckets Supabase](https://supabase.com/docs/guides/storage/buckets/fundamentals) · [Preços Supabase](https://supabase.com/pricing) · [Render Cron](https://render.com/docs/cronjobs) · [Discos Render](https://render.com/docs/disks).

A referência é **cerca de 15 MB** para sete pacotes de 2,1 MB. O teto planejado de sete execuções de 12 minutos e sete artefatos de até 8 MB dá 84 minutos e 56 MB. Às tarifas de US$ 0,006/min no Linux padrão e US$ 0,25/GB-mês de armazenamento, com retenção de 14 dias, estime até **US$ 0,52 fora da franquia** e **US$ 0 se houver franquia suficiente**. Disparos de homologação, tentativas avulsas e outros projetos da conta consomem a mesma franquia. No GitHub Free, confira os US$ 12/mês de computação e os 500 MB de armazenamento incluídos. [Cobrança do Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

## Fontes e direitos

| Fonte | O que o piloto usa | Condição e lacunas |
| --- | --- | --- |
| Tomsk / SOS‑70 | Captura já revisada, SHA-256 fixado, crédito e URL oficial. Eixo de 22 a 24/11/2026. Captura em 23/11 às 21h25 BRT. Hora observacional desconhecida. | O responsável informou autorização para site e cartão com atribuição. Confirmar por escrito o processamento recorrente e a guarda da entrada e dos derivados no repositório privado. A obtenção automatizada da fonte fica para avaliação própria. |
| BGS Norte/Leste | Dois JPEGs arquivados de 14/11/2026, com hashes e crédito British Geological Survey © UKRI 2026. A data vem do gráfico. Hora observacional e horário de coleta não estão registrados no manifesto. | O resumo de 06/11 registra reprodução não comercial e busca automatizada pela página oficial. O pacote daquela etapa foi delimitado a `/atual`. Confirmar cobertura dos cartões no runner e do armazenamento privado antes de habilitar. Uma coleta nova ou por API requer confirmar o escopo e a cadência. |
| NOAA/SWPC | As duas APIs de leitura do SCHUMANN para GOES e Kp, com recibos e relógios por fonte. | Uma medida verificada pode estar recente, antiga, parcial ou indisponível. A hora da consulta e a hora de geração são campos separados da observação. |

Registros e referências: [autorização e operação BGS](../research/bgs-visual/AUTORIZACAO_E_OPERACAO.txt) · [cartão oficial](cartao-oficial.md) · [SOS‑70](https://sos70.ru/) · [reprodução BGS](https://www.bgs.ac.uk/bgs-intellectual-property-rights/using-bgs-copyright-material/).

Para a etapa futura de coleta, confirmar endpoint permitido, atribuição, cadência, cache e prazo de guarda com cada fonte. Só depois projetar descoberta read-only e validação de novas imagens em módulo separado. Uma nova resposta, ETag ou horário de download não estabelece observação nova. Confirme o período de cada arquivo antes de aceitar seu hash. A rotina BGS foi informada como tipicamente posterior às 07h BRT. A consulta de cartões e essa futura coleta precisam de janelas próprias. [Registro técnico BGS](redesign-observatorio-2026-11.md)

## Diário, falhas e checkpoint

- O início é uma data civil. O executor aceita somente os sete dias consecutivos daquele início, em `America/Sao_Paulo`. A chave do artefato combina início e dia. Há concorrência de um job, sem cancelamento de job ativo e sem sobrescrever artefatos. Uma repetição verifica e devolve a edição já registrada, sem nova consulta.
- A cada dia, recupera o artefato do dia anterior pelo nome exato e, quando indicado, o artefato original da última candidata. Exige a primeira tentativa bem-sucedida do workflow no mesmo repositório e na branch padrão. Verifica expiração, manifesto, dimensões, hashes e marcadores observacionais. A primeira rodada começa com a referência aprovada já no código. Um pacote com mais de 7,5 MB antes de empacotar é rejeitado, deixando margem para o limite de 8 MB do ZIP na restauração.
- Dados NOAA repetidos ficam registrados como `unchanged`. Ausência total, incoerência, corrupção, perda de proveniência e falha de composição podem virar `blocked`. Se apenas uma fonte observacional for válida, prevalecem os estados explícitos da Fase 1. Nenhuma rodada troca a origem das datas ou a visibilidade.
- Se faltar o artefato de ontem ou da candidata original, estiver expirado, duplicado, corrompido ou vier de outra execução, o job encerra antes da coleta e mantém os marcadores existentes. Confira acesso e existência pelo run de origem. Com acesso de leitura, inspecione a primeira tentativa via `gh api repos/<repo-privado>/actions/runs/<run-id>/attempts/1` e baixe o artefato para revisão em pasta restrita com `gh run download <run-id> --repo <repo-privado> --name <artefato> --dir <pasta-privada>`. Confira o dia, a origem e todos os hashes. Se a causa foi transitória e o dia civil ainda estiver aberto, faça um novo disparo manual nesse dia. O botão **Re-run** não executa o job. Se o registro for irrecuperável ou o dia tiver passado, encerre a janela e registre a lacuna antes de aprovar novas datas.

## Ativação e interrupção

1. Após autorização específica, preparar um repositório privado independente, a partir de um snapshot revisado. Manter Actions desligado durante a preparação e copiar somente o workflow do piloto, sem importar o cron do ELF ou o CI do site. Restringir acesso e verificar franquia e retenção. O repositório privado não é um fork público.
2. Após confirmar os direitos, provisionar no mesmo repositório uma release **privada por visibilidade do repositório** com a tag `schumann-pilot-input` e os anexos revisados `tomsk.jpg` e `coleta.json`. Manter os anexos fora do Git. O workflow recupera apenas os dois anexos autorizados e confere o hash do original. O prazo de guarda desses anexos é separado da expiração dos artefatos e deve respeitar os termos confirmados.
3. Na conta de quem dispara o teste ou administra a agenda, conferir Settings → Notifications → System → Actions → **Don't notify**. Conferir também webhooks e integrações do repositório. O YAML não altera notificações nativas. A variável só documenta a checagem. Repetir a verificação se mudar quem configura ou reativa a agenda. [Preferências de conta](https://docs.github.com/en/subscriptions-and-notifications/how-tos/managing-github-actions-notifications) · [Destinatários de execução](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)
4. Registrar `CARD_PILOT_START_DATE` no padrão `YYYY-MM-DD` e confirmar `CARD_PILOT_RIGHTS_CONFIRMED` e `CARD_PILOT_NOTIFICATIONS_OFF`. Só após aprovação, definir `CARD_PILOT_ENABLED=true` e homologar a primeira rodada com acesso autenticado e sem acesso anônimo. O workflow manual precisa estar na branch padrão privada.
5. A alteração de ativação futura pode acrescentar `cron: '0 7 * * *'` e `timezone: America/Sao_Paulo` em `on.schedule` somente no repositório privado. O GitHub pode atrasar ou perder disparos no início da hora. Registrar a data e o horário efetivos, sem suprir automaticamente dias perdidos. Nenhuma agenda faz parte deste PR. [Agendamento do Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
6. Para interromper, desativar `CARD_PILOT_ENABLED`, desligar o workflow ou remover a agenda na branch privada e cancelar um job em andamento. Ao fim do sétimo dia retirar o disparo agendado. Preservar a visibilidade privada até expirar os artefatos e cumprir a guarda da entrada. Nenhuma dessas ações exige alterar o site.

### Conferências na conta GitHub

- Em **Billing and licensing**, conferir saldo de computação e armazenamento compartilhado. Registrar um orçamento com interrupção de gasto compatível com a autorização disponível. Sem franquia suficiente, manter o piloto desabilitado até aprovação.
- Em **Settings → Actions → General**, confirmar runner padrão, execução apenas do workflow revisado, token somente leitura, ações autorizadas, permissão para upload no repositório privado e limite de retenção de pelo menos 14 dias. Conferir as políticas herdadas da organização. [Configurações do Actions](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository) · [Retenção por artefato](https://github.com/actions/upload-artifact#retention-period)
- Revisar colaboradores, aplicativos, webhooks e permissões para alterar branch padrão, variáveis e visibilidade. Só autorizar acesso necessário. Verificar **Don't notify** na conta que controla os disparos e confirmar que nenhuma integração espelha logs ou artefatos. As variáveis do workflow registram as conferências humanas.
- Fazer o aceite de acesso com leitor autorizado e sessão anônima. Após a janela, retirar os anexos Tomsk conforme o prazo acordado. O arquivo Git contém os dois originais BGS e a expiração de artefatos só alcança o upload diário. Se a autorização limitar a guarda dos BGS ao piloto, confirme antes do provisionamento o procedimento de eliminação de todas as cópias de entrada, inclusive o histórico privado e cópias locais.

## Provisionamento do snapshot mínimo

Registre o SHA completo da árvore aprovada pelo CI. A inspeção abaixo valida os nomes, as datas, os créditos e os hashes BGS e calcula o tamanho e o SHA-256 do TAR em memória.

```sh
node scripts/card/export-private-pilot.mjs "$sha_aprovado"
```

São 19 arquivos. A lista inclui o workflow manual, o lockfile congelado, os módulos do gerador, o arquivo BGS verificado e o manifesto da edição pública de referência. A captura Tomsk e seu recibo seguem o fluxo de anexos privados após aprovação dos direitos. O snapshot usa arquivos rastreados no commit indicado. A lista explícita exclui o histórico do site, outras automações, credenciais, arquivos locais e PNGs da edição de referência.

Após confirmar os direitos de processamento e guarda, gere o TAR local em um diretório restrito fora de qualquer checkout. O comando exige um destino absoluto novo e grava com permissão `0600`.

```sh
node scripts/card/export-private-pilot.mjs "$sha_aprovado" --rights-confirmed --output "$tar_privado"
shasum -a 256 "$tar_privado"
tar -tf "$tar_privado"
```

Compare o SHA e os caminhos com a inspeção. Extraia em um diretório dedicado e vazio. Depois da autorização para provisionar, importe somente o conteúdo conferido para um repositório privado independente com Actions desabilitado, preservando a branch padrão e a lista de acessos aprovadas. Valide a instalação congelada com `bun install --frozen-lockfile` nessa árvore. Guarde o SHA de origem e o hash do TAR no registro operacional privado.

## Validação antes da operação

O CI de validação mede a instalação congelada, a renderização dos três formatos em Chromium Linux com imagens sintéticas mantidas em memória e o upload de evidências públicas da aplicação. O workflow utiliza 12 minutos no job, com até 2 para instalar, 8 para recuperar, coletar e renderizar e 1 para upload. O caminho mais longo previsto tem até 11 operações GitHub de 16 s, 35 s para coleta e dois renderizadores de até 120 s, totalizando 7 min 31 s de espera limitada por processo na fase de preparação. O limite do job interrompe lentidão de infraestrutura.

Antes de adicionar agenda, medir instalação, preparação e upload em um primeiro disparo privado autorizado e em outro que recupere um checkpoint válido. Registrar os tempos dos passos e o tamanho do ZIP. Aceite sugerido de até 9 minutos de execução no runner, sem contar fila, com ao menos 3 minutos de margem, acesso anônimo bloqueado e restauração dos hashes. Se alguma etapa estourar sua janela ou não produzir checkpoint íntegro, manter a agenda desativada e reavaliar a causa.

## Integração dos PRs

Integrar primeiro o PR #9. Depois, conferir a nova árvore da `main`, trazer a base para a branch do PR #10 sem reescrever histórico e redirecionar o PR #10 à `main`. Se o PR #9 entrar por squash, comparar as árvores do conteúdo antes de confiar na lista de commits, pois o SHA ancestral terá mudado. Para promover o PR #10 futuramente, conferir que o diff contém somente revisões do piloto e reexecutar o CI sobre a base final. A automação privada continua fora do site e ainda depende da autorização de ativação.
