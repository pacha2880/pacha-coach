-- Cohorte de ejemplo (datos inventados). Las direcciones del grupo y del coach las da el hub (parte A).
-- Las personas reales se cargan en la D1 remota con `npm run persona -- agregar …` (ver README).
-- Sin mensajes sábado ni domingo: el lunes cubre el fin de semana.
INSERT INTO cohorts (id, name, hora_envio, zona_horaria, meta_por_dia, modo, fecha_inicio, dias_sin_envio)
VALUES (1, 'Cohorte demo', '21:00', 'America/La_Paz', 1, 'ensayo', '2026-11-10', '0,6');

INSERT INTO people (cohort_id, name, cf, vjudge, list_token) VALUES
  (1, 'Andrea',  'cf_andrea',  'vj_andrea',  'demoLista0000001'),
  (1, 'Salomon', 'cf_salomon', 'vj_salomon', 'demoLista0000002'),
  (1, 'Mateo',   'cf_mateo',   'vj_mateo',   'demoLista0000003');
