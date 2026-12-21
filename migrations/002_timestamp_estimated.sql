-- Marca as leituras cujo horário é estimado (atualização da fonte menos o
-- atraso da imagem) e não informado pela fonte. Aplicar ANTES de publicar o
-- coletor que grava este campo.
ALTER TABLE measurements
ADD COLUMN IF NOT EXISTS timestamp_is_estimated BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN measurements.timestamp_is_estimated IS
  'true: horário estimado (atualizado da fonte - atraso_horas); false: horário informado pela fonte.';
