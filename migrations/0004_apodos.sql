-- Otros nombres con los que se puede preguntar por alguien («/azar Lucho»), separados por comas.
-- El bot lo sigue llamando por people.name. Se cargan con `npm run persona -- editar <id> --apodos …`.
ALTER TABLE people ADD COLUMN apodos TEXT NOT NULL DEFAULT '';
