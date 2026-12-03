-- Un grupo = una cohorte. Otro grupo es otra fila, no código nuevo.
CREATE TABLE cohorts (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  group_address TEXT,                       -- dirección opaca del grupo (la da el hub)
  coach_address TEXT,                       -- dirección opaca del chat privado del coach
  hora_envio    TEXT NOT NULL,              -- 'HH:MM' en zona_horaria
  zona_horaria  TEXT NOT NULL,              -- IANA, ej. 'America/La_Paz'
  meta_por_dia  INTEGER NOT NULL DEFAULT 1,
  modo          TEXT NOT NULL DEFAULT 'ensayo' CHECK (modo IN ('ensayo', 'activo')),
  fecha_inicio  TEXT NOT NULL,              -- 'YYYY-MM-DD', día 1 del entrenamiento
  dias_sin_envio TEXT NOT NULL DEFAULT '',  -- días de la semana sin mensaje (0 = domingo … 6 = sábado), ej. '0,6'
  activa        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE people (
  id           INTEGER PRIMARY KEY,
  cohort_id    INTEGER NOT NULL REFERENCES cohorts(id),
  name         TEXT NOT NULL,
  cf           TEXT,
  vjudge       TEXT,
  list_token   TEXT NOT NULL UNIQUE,        -- token público de contest-generator
  address      TEXT UNIQUE,                 -- dirección opaca de su chat privado (la da el hub)
  silenciado   INTEGER NOT NULL DEFAULT 0,
  items_json   TEXT,                        -- última copia de los ítems de su lista
  terminado_en TEXT                         -- fecha en que terminó la lista
);

-- Una fila por persona y día de cohorte. Solo se guarda si la lista se leyó bien.
CREATE TABLE snapshots (
  person_id   INTEGER NOT NULL REFERENCES people(id),
  fecha       TEXT NOT NULL,                -- día de la cohorte, 'YYYY-MM-DD' local
  solved_json TEXT NOT NULL,                -- claves resueltas, ej. ["2258C","2271D"]
  solved      INTEGER NOT NULL,
  total       INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (person_id, fecha)
);

-- Una fila por cohorte y día: evita mandar dos veces y guarda tono y frase para no repetir.
CREATE TABLE sent_log (
  cohort_id  INTEGER NOT NULL REFERENCES cohorts(id),
  fecha      TEXT NOT NULL,
  estado     TEXT NOT NULL DEFAULT 'enviando' CHECK (estado IN ('enviando', 'enviado', 'sin_envio', 'error')),
  tono       TEXT,
  frase_id   TEXT,                          -- id del banco, o NULL si la escribió el LLM
  fuente     TEXT,                          -- 'llm' | 'banco'
  motivo     TEXT,                          -- por qué se usó el banco, si aplica
  texto      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (cohort_id, fecha)
);
