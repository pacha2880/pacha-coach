-- Lo que el cron leyó de la lista después del último corte: {"solved": [claves], "leido": ISO en UTC}.
-- Con esto los comandos cuentan lo resuelto en el día. El corte la vuelve a NULL; el reporte no la usa.
ALTER TABLE people ADD COLUMN hoy_json TEXT;
