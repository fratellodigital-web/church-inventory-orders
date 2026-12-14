-- Settori delle chiese allineati con Amministra: 01, 02, 03, 04.
-- Prima igrejas.regiao conteneva la "località" (Belvedere, Codogno, ...).
-- Ora contiene il settore, assegnato in base al codice della chiesa (igrejas.cidade).
-- Le chiese senza codice riconosciuto restano senza settore (NULL) e vanno
-- sistemate a mano nel pannello admin.

UPDATE public.igrejas AS ig
SET regiao = m.settore
FROM (VALUES
  ('01-0001', '03'), -- SPOLTORE (PESCARA)
  ('01-0002', '04'), -- BELVEDERE MARITTIMO
  ('01-0003', '04'), -- BELVEDERE MARITTIMO - MALAFARINA
  ('01-0007', '04'), -- CHORIO
  ('01-0009', '04'), -- LIONI
  ('01-0010', '04'), -- TRENTOLA DUCENTA (AVERSA)
  ('01-0011', '04'), -- BARONISSI (SALERNO)
  ('01-0012', '01'), -- ALTEDO (BOLOGNA)
  ('01-0013', '01'), -- COLLECCHIO (PARMA)
  ('01-0014', '01'), -- CODOGNO
  ('01-0015', '03'), -- ROMA
  ('01-0017', '02'), -- GENOVA
  ('01-0018', '01'), -- SAN GIORGIO BIGARELLO (MANTOVA)
  ('01-0019', '02'), -- SESTO SAN GIOVANNI (MILANO)
  ('01-0020', '03'), -- CAMPOBASSO - PETRELLA TIFERNINA
  ('01-0021', '02'), -- SPINETTA MARENGO (ALESSANDRIA)
  ('01-0022', '02'), -- BEINETTE (MONDOVI)
  ('01-0023', '02'), -- PIANEZZA (TORINO)
  ('01-0025', '04'), -- MESSINA
  ('01-0030', '01'), -- FIRENZE
  ('01-0031', '02'), -- AOSTA
  ('01-0035', '01'), -- DUEVILLE
  ('01-0036', '01'), -- OPPEANO (VERONA)
  ('01-0038', '04'), -- RAGUSA
  ('01-0041', '04'), -- STATTE (TARANTO)
  ('01-0042', '02'), -- BUSTO ARSIZIO
  ('01-0045', '01'), -- PIACENZA
  ('01-0048', '01'), -- TORRE BOLDONE (BERGAMO)
  ('01-0049', '03'), -- ROSETO DEGLI ABRUZZI
  ('01-0050', '01'), -- PORTOFERRAIO (ISOLA D'ELBA)
  ('01-0051', '03'), -- TERAMO
  ('01-0052', '02'), -- LODI
  ('01-0055', '04'), -- CERENZIA
  ('01-0058', '02'), -- BIELLA
  ('01-0059', '01'), -- RONCADE
  ('01-0060', '02'), -- INVERIGO
  ('01-0061', '04'), -- PALERMO
  ('01-0062', '04'), -- GUARDIA PIEMONTESE
  ('01-0063', '01'), -- BARBERINO VAL D'ELSA (SIENA)
  ('01-0064', '02'), -- BIANZONE (SONDRIO)
  ('01-0065', '01'), -- TRIESTE
  ('01-0066', '01'), -- FERRARA
  ('01-0067', '03'), -- FROSINONE
  ('01-0068', '01') -- TRENTO
) AS m(codice, settore)
WHERE ig.cidade = m.codice;

-- Palermo (costruzione) non ha codice: stesso settore di Palermo.
UPDATE public.igrejas SET regiao = '04'
WHERE (cidade IS NULL OR cidade = '') AND nome ILIKE 'PALERMO%';

-- Tutto ciò che non è un settore valido diventa NULL.
UPDATE public.igrejas SET regiao = NULL
WHERE regiao IS NOT NULL AND regiao NOT IN ('01', '02', '03', '04');

ALTER TABLE public.igrejas DROP CONSTRAINT IF EXISTS igrejas_regiao_check;
ALTER TABLE public.igrejas ADD CONSTRAINT igrejas_regiao_check
  CHECK (regiao IS NULL OR regiao IN ('01', '02', '03', '04'));
