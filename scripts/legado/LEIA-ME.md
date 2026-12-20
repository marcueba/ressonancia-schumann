# Scripts legados

Scripts avulsos que ficavam na raiz do repositório, guardados aqui só para
consulta. Nenhum faz parte do build, dos testes ou das automações.

- `fix_*`, `patch_*`, `update_*`: edições pontuais de código já aplicadas.
  Rodá-los de novo pode estragar arquivos atuais.
- `poc*`: provas de conceito da extração de frequências do SOS-70.
- `manual_collector.ts`, `final_validation*.ts`, `test_*.ts`, `test-db.ts`,
  `test-norm.ts`, `audit_db.cjs`: acessam o Supabase configurado no `.env`
  (produção). Não rodar.
