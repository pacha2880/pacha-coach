-- Telegram no deja que un bot escriba primero: el reporte privado solo va a quien ya le escribió
-- al bot por privado (/start o cualquier comando). Se marca la primera vez.
ALTER TABLE people ADD COLUMN inicio_privado TEXT;
