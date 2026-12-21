# Cartão oficial Ressonância Schumann

A Visão geral oferece acesso por **Cartão diário**. A rota `/cartao` redireciona sem cache para a edição mais recente. Para compartilhar, use `/cartao/<id>`. O HTML inicial contém metadados Open Graph com URLs HTTPS do domínio oficial. O PNG vertical de 1080 × 1350 tem download próprio. A prévia Open Graph tem 1200 × 630. A imagem original de cada edição conserva seu URL.

O servidor responde com arquivos prontos via GET e HEAD. A página e o redirecionamento têm `Cache-Control: no-store`. Os dois PNGs da edição usam cache imutável. Uma mudança nos dados, nos estados ou no template recebe outro ID. Preserve os diretórios de versões já publicadas para manter os links. O build valida dimensões e SHA-256 e monta apenas HTML, PNGs, miniaturas JPEG e o script público de cópia de link. Fonte, manifesto interno, ponteiro da edição e pacote do servidor ficam fora da raiz estática.

## Geração

Veja [cartao-diario.md](cartao-diario.md). Para levar uma edição ao site, copie a pasta da edição e o ponteiro `latest.json` para `server/assets/cards` em uma atualização autorizada. O serviço não consulta fontes nem abre o Chromium ao responder, e o build monta os arquivos sem usar a rede. `CHROME_PATH` permite indicar um navegador local.

O estado de frescor corresponde ao instante de geração. Os limiares são 30 minutos para GOES e seis horas para Kp.

A edição ilustrada `6c04c036d2b9870e94c3343d` foi gerada em 07/12/2026 às 22h53 BRT. Os dois canais BGS mostram o arquivo de 14/11/2026. O eixo Tomsk tem marcas de 22 a 24/11/2026. O manifesto registra os horários NOAA e a integridade dos PNGs distribuídos no download vertical e no Open Graph. O JPEG SOS-70 de entrada permanece fora do repositório.

Para uma prévia com a marca de revisão local, use `npm run card:generate -- <amostras> <pasta-fora-do-repositorio> --preview`.

A comparação responsiva em navegador simula uma prévia larga. A aparência e o momento em que a imagem aparece no WhatsApp dependem do aplicativo e do cache do link.

## Publicação e reversão

Para a primeira publicação, homologue a edição no domínio e confira GET e HEAD dos PNGs, os cabeçalhos, o download e a resolução da prévia em um crawler social. Se houver regressão grave, restaure o deploy anterior e reverta o commit do cartão em uma alteração de Git independente. Para regressão restrita à edição, use o ponteiro de uma edição anterior aprovada e preserve os URLs históricos.
