-- Claves resueltas de una lista que todavía no tiene su primer corte: con esto /progreso contesta desde que se asigna.
-- La pone scripts/persona.ts al asignar la lista, la actualiza el cron y el primer corte la vuelve a NULL.
ALTER TABLE people ADD COLUMN avance_json TEXT;
