# Scripts legados

Scripts avulsos que ficavam na raiz do repositório, guardados aqui só para
consulta. Nenhum faz parte do build, dos testes ou das automações (GitHub
Actions). Os scripts de edição pontual (`fix_*`, `patch_*`, `update_*`), os
que acessavam o Supabase de produção e as cópias de páginas e imagens do
SOS-70 foram apagados; a cópia antiga do projeto em `SCHUMANN-arquivo` ainda
os guarda.

## O que restou

- `poc.py`, `poc_bounds.py`, `poc_shm_full.py`, `poc_srf.py`, `poc_srf2.py`,
  `poc_time.py`, `poc_time2.py`, `poc_time3.py`, `poc_output.csv`,
  `inspect_plots.py`, `check_exif.py`: provas de conceito da extração de
  frequências do espectrograma do SOS-70 (ver `docs/tomsk-extraction-poc.md`).
  Usavam imagens de `poc-shm/` e `sos70_assets/`, que não estão mais no
  repositório; para rodar de novo, seria preciso baixar as imagens.
  Os resultados numéricos seguem em `poc-shm/` (CSV e `metrics.json`).
- `check_tomsk.ts`: lê o Supabase configurado no `.env` (produção). Não rodar.
- `link_eri.cjs`, `restore_eri_dash.cjs`: edições antigas de
  `src/pages/Dashboard.tsx`. Rodá-las de novo estraga o arquivo atual.
- `screenshot.cjs`, `visual_tests.cjs`: capturas de tela antigas com
  Puppeteer.
- `investigate.sh`: comandos de diagnóstico do Git.
