# Cartão oficial Ressonância Schumann

A Visão geral oferece acesso por **Cartão diário**. A rota `/cartao` redireciona sem cache para a edição mais recente. Para compartilhar, use `/cartao/<id>`. O HTML inicial contém metadados Open Graph com URLs HTTPS do domínio oficial. O PNG vertical de 1080 × 1350 tem download próprio. A prévia Open Graph tem 1200 × 630. A imagem original de cada edição conserva seu URL.

O servidor responde com arquivos prontos via GET e HEAD. A página e o redirecionamento têm `Cache-Control: no-store`. Os dois PNGs da edição usam cache imutável. Uma mudança nos dados, nos estados ou no template recebe outro ID. Preserve os diretórios de versões já publicadas para manter os links. O build valida dimensões e SHA-256 e monta apenas HTML, PNGs, miniaturas JPEG e o script público de cópia de link. Fonte, manifesto interno, ponteiro da edição e pacote do servidor ficam fora da raiz estática.

## Geração e revisão

Use Node e as dependências já instaladas do projeto. A geração usa Chrome local no macOS ou o Chromium já utilizado pelo build no Linux. `CHROME_PATH` permite indicar um executável local.

```sh
scratch="$(mktemp -d)"
npm run card:collect -- "$scratch/fontes"
npm run card:generate -- "$scratch/fontes" "$scratch/edicoes" --release "$captura_tomsk_verificada"
```

A coleta consulta uma vez as APIs solar e geomagnética públicas do SCHUMANN. As respostas ficam na pasta temporária. A geração valida os hashes, usa somente observações NOAA comprovadas e grava a edição e seu manifesto. Revise as imagens, a proveniência e a hora da geração. Transporte somente a pasta da edição aprovada e o ponteiro `latest.json` para `server/assets/cards` em uma atualização revisada. O serviço não faz consultas nem abre Chromium ao responder. O build monta os arquivos sem consultar a rede. Em desenvolvimento, execute `npm run build:card` antes de navegar até o cartão.

A geração e as observações usam campos distintos. O estado de frescor corresponde ao instante de geração e está indicado na página. Os limiares são 30 minutos para GOES e seis horas para Kp. Amplitude ELF poderá ser adicionada como seção opcional dos dados normalizados quando a metodologia, os horários e o uso da fonte tiverem sido validados. A atualização é feita por edição revisada. O nome do link identifica o formato editorial diário e o cabeçalho informa a data efetiva de geração.

Para `--release`, a pasta `captura_tomsk_verificada` deve conter `tomsk.jpg` e `coleta.json` da captura revisada. O responsável pelo projeto confirmou autorização do SOS-70 para uso no site e no cartão com atribuição. Os dois PNGs citam Tomsk · SOS-70, British Geological Survey © UKRI 2026 e NOAA/SWPC. As figuras BGS estão sujeitas a uso não comercial. A lista de originais verificados é mantida em `scripts/card/spectrograms.mjs`. Uma troca de imagem exige revisão da origem, do período exibido, dos hashes e da atribuição. O PNG guarda o eixo rotulado no gráfico Tomsk e informa o horário observacional desconhecido. As datas dos BGS vêm do catálogo verificado.

A edição ilustrada `6c04c036d2b9870e94c3343d` foi gerada em 07/12/2026 às 22h53 BRT. Os dois canais BGS mostram o arquivo de 14/11/2026. O eixo Tomsk tem marcas de 22 a 24/11/2026. O manifesto registra os horários NOAA e a integridade dos PNGs distribuídos no download vertical e no Open Graph. O JPEG SOS-70 de entrada permanece fora do repositório.

## Prévia com espectrogramas

Para avaliar os JPEGs verificados do BGS, execute `npm run card:generate -- <amostras> <pasta-fora-da-worktree> --preview`. Um argumento adicional com o diretório da captura local Tomsk inclui o JPEG SOS-70. Os dois formatos saem com a marca de revisão local e um `preview.json`. As prévias ficam fora do arquivo distribuído.

## Miniatura de compartilhamento

Para criar uma miniatura com o espectrograma Tomsk da edição já aprovada, execute `node scripts/card/gerar-compartilhamento.mjs <pasta-da-edição> <captura-tomsk-verificada>`. O comando confere o JPEG de origem, gera a miniatura e registra no manifesto seu SHA-256 e o da fonte. O build aceita somente as miniaturas declaradas e validadas. Cada arquivo `og-<hash>.jpg` tem URL imutável. A versão indicada por último no manifesto é usada pelos metadados Open Graph e Twitter. Os URLs anteriores continuam acessíveis. O cartão vertical, os horários e o corpo da página são mantidos.

A comparação responsiva em navegador simula uma prévia larga. A aparência e o momento em que a imagem aparece no WhatsApp dependem do aplicativo e do cache do link.

## Publicação e reversão

Para a primeira publicação, homologue a edição no domínio e confira GET e HEAD dos PNGs, os cabeçalhos, o download e a resolução da prévia em um crawler social. Se houver regressão grave, restaure o deploy anterior e reverta o commit do cartão em uma alteração de Git independente. Para regressão restrita à edição, use o ponteiro de uma edição anterior aprovada e preserve os URLs históricos.
