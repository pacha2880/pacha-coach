# Estado de «Maestro y las listas» (23 dic 2026)

Trabajo a medias, guardado para retomarlo sin el chat. El diseño está en [PLAN-maestro-listas.md](PLAN-maestro-listas.md). **Nada está desplegado ni publicado.** El código está en la rama local `maestro-listas` de pacha-coach, pacha-hub y pacha-rag.

| Repo | Hecho | Falta |
|---|---|---|
| pacha-hub | Delegación con `comando`, migración 0008 y README. Revisado por otro agente: 64 tests y tipos en verde | Desplegar |
| pacha-coach | `/siguiente`, `/progreso` y `/azar` con `todos` o un nombre. 146 tests en verde según quien lo implementó | La revisión independiente se cortó: correr tests y tipos otra vez y leer el diff |
| pacha-rag | `src/listas.ts` y evaluación. Con Haiku real: 0 falsos positivos de 29 y 26 de 26 comandos exactos, con casos que también sirvieron para ajustar | La revisión independiente se cortó. `eval/listas-revision.jsonl` son casos nuevos del revisor, sin resultado reportado |

## Arreglos pendientes antes de desplegar

1. pacha-rag: «dame un ejercicio al azar» y «dame el siguiente ejercicio» no llegan a la herramienta, porque los atrapa la regla fija `resolver_por_mi` (`src/charla/disparo.ts`).
2. pacha-rag: subir `max_tokens` de 200 a 300 (se vio un máximo de 157) y cortar los nombres largos en un espacio, no a mitad de palabra.
3. pacha-rag: con la CPU cargada, algunos tests pasan el tope de 5 s de vitest; con `--testTimeout=60000` pasaron los 79.
4. pacha-coach: un alumno sin snapshot, en una cohorte con cortes, recibe «Ya no te queda nada en la lista» en `/siguiente` y `/start`. Es anterior a este cambio.

## Orden de despliegue

1. pacha-coach: `npm run deploy`.
2. pacha-hub: `npm run db:migrate`, `npm run deploy` y `npm run route -- pacha-coach --comandos azar --orden 0`.
3. pacha-rag: `npm run deploy`.
4. Probar en Telegram los ejemplos del plan, en el grupo y por privado.

## Deploy desde GitHub

Los tres repos tienen `.github/workflows/deploy.yml` en la rama: un push a `main` corre tipos y tests, aplica las migraciones y despliega. `CLOUDFLARE_ACCOUNT_ID` ya está en los secretos de los tres. Falta `CLOUDFLARE_API_TOKEN`; sin él, el workflow avisa y no despliega.

- La cuenta de Cloudflare es la de pacha2881.
- Permisos del token: Workers Scripts (editar), D1 (editar), Workers R2 (leer) y Account Settings (leer). La plantilla «Edit Cloudflare Workers» no incluye D1. No se probó si a pacha-rag le hace falta otro por Vectorize.
- El formulario no se pudo comprobar: Claude in Chrome lee otras páginas, pero no el dashboard de Cloudflare.

## Skills reducidas

De 153 KB a 121 KB; un segundo agente restauró 21 reglas. Commits locales sin push en cv-skills, remote-job-hunt, cp-skills, reflective-journal, pacha-teach-me y teach-me. En sansi-cup-2026-contest los cambios siguen sin commit en la carpeta principal, y se estaba creando el worktree `detox-skills` (rama `claude/detox-skills`) para llevarlos ahí. Los originales de las skills sin git están en `~/.claude/respaldo-skills-2026-12-23`, junto con `CLAUDE.propuesto.md`, una versión corta del CLAUDE.md global sin aplicar.
