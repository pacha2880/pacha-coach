# pacha-coach

Bot que cada noche manda al grupo de Telegram el avance de cada persona en su lista de Codeforces, con una frase cuyo tono sale de los datos. Meta: **al menos 1 problema por día**.

Diseño inicial: `pacha-hub/docs/RECORDATORIOS.md`. Si no coincide con el código, vale el código.

```
contest-generator (Render)  ◄─ fetch ─  pacha-coach (Worker + D1)  ─ /send ─►  pacha-hub  ─►  Telegram
   API pública, no se toca               cron */5, snapshots, tono, Groq          ◄─ callback ─
```

## Estructura

| Carpeta | Qué hay |
|---|---|
| `src/core/` | Núcleo puro, sin red: métricas, reglas de tono, encabezado, banco de frases, prompt y validación |
| `src/adapters/` | Bordes: `lists` (contest-generator), `llm` (Groq), `hub` (pacha-hub, con `mockHub`) |
| `src/sync.ts` | Snapshot diario idempotente |
| `src/redaccion.ts` | Mensaje del día: encabezado + frase del LLM, o del banco si falla |
| `src/run.ts` | Tick del cron: hasta 2 cohortes vencidas por tick |
| `scripts/simulate.ts` | Simula 30 días e imprime los mensajes |

Otra cohorte es otra fila en `cohorts` (con sus `people`), no código nuevo.

## Uso

```
npm test                    # tests (vitest + D1 local)
npm run simulate            # 30 días con frases del banco, sin red
npm run simulate -- --llm   # 30 días con Groq (lee GROQ_API_KEY de .dev.vars), ~10 min
```

Escribe también `simulacion.md` (no se commitea).

## Decisiones tomadas al implementar (29 nov)

- **`touched: true`** en la lista de contest-generator = resuelto (coincide con 8/5/2 del diseño).
- **Primer día:** manda el mensaje con los totales de cada uno (`📊 Andrea · 8/35 · le faltan 12…`), sin "+N de hoy" y sin acusar a nadie. Tono motivador.
- **Sin mensajes el fin de semana** (`cohorts.dias_sin_envio = '0,6'`): sábado y domingo el cron solo guarda el snapshot. El lunes cubre sábado a lunes (`resumen de sábado a lunes`, `+3 desde el viernes`), la meta del período es 3, y se puede quejar de quien no hizo nada el finde. Los tonos de la anti-repetición son los de los 2 últimos mensajes enviados.
- **Motivador:** solo en cohortes que sí mandan el fin de semana, el lunes gana a decepcionado, enojado y sarcástico (y a competitivo si el finde fue malo). Motivador es además el último recurso de la regla anti-repetición.
- **Eventos siempre alegres:** banda cerrada, primer rating o lista terminada se festejan aunque alegre haya salido los 2 días anteriores.
- **Competitivo** presiona al más atrasado de los que no cumplieron, nunca a quien cumplió.
- **Mixto (algunos sí, otros no):** sarcástico si alguno de los que no cumplió lleva 2+ días sin resolver; si no, competitivo.
- **Lista sin leer** (Render o Codeforces caídos): no se guarda snapshot, la línea dice `❔ … hoy no pude leer su lista` y esa persona no cuenta para el tono.
- **Banco:** las 36 frases del diseño, cada una con la condición en que aplica (p. ej. "cerró la banda" solo si alguien cerró una). Se agregó `alegre-7` para "terminó la lista", y "35 en 35 días" pasó a `{total} en {total} días`. Sin repetir en 14 días; si todas se usaron, la usada hace más tiempo.
- **Datos para el LLM:** quién cumplió y quién no, `todos_cumplieron`, a quién presionar, y los logros solo si pasaron (un campo que no aparece = no pasó). Temperatura 0.7.
- **Validación de la frase del LLM:** máx. 300 caracteres y 2 líneas, sin comillas internas ni huecos `{…}`, todo número debe aparecer en los datos, nombres escritos igual (sin tildes agregadas), y rechaza "todos" si no todos cumplieron, bandas cerradas o rachas que no pasaron, y reproches a quien cumplió.

## Comandos (B6)

Llegan del hub firmados a `POST /hub/callback` y se responden desde D1, sin esperar a Render. Solo estos; el texto libre y las menciones devuelven 204 (las contesta pacha-rag).

| Comando | En privado | En el grupo |
|---|---|---|
| `/start` | Saludo, avance y próximo problema | Igual que /progreso |
| `/info` | Cómo funciona: meta, hora, fin de semana, corte de las 21:00 | 1 línea |
| `/progreso [todos\|nombre]` | Avance completo: racha, días sin resolver, proyección, bandas | 1 línea con el puesto |
| `/siguiente [todos\|nombre]` | Próximo problema sin resolver, con link | 1 línea con link |
| `/azar [todos\|nombre] [rating]` | Un problema sin resolver al azar, con link | 1 línea con link |
| `/nombre [nuevo]` | Cómo le dice el bot | 1 línea |
| `/silencio` | Apaga o prende su reporte privado (`people.silenciado`) | 1 línea: es solo por privado |

Las personas se reconocen por su dirección opaca (`people.address`). Un desconocido en privado recibe "no te tengo registrado" y, si escribió `/start`, se avisa al coach; en el grupo se lo ignora. `/start` también lo recibe pacha-rag: el hub junta las dos respuestas, así que aquí no se menciona al RAG.

**De quién se responde** en `/progreso`, `/siguiente` y `/azar`:

- **Sin argumento**, de quien escribe. El coach (`cohorts.coach_address`) no tiene lista: para él es lo mismo que `todos`.
- **`todos`** da el problema de cada persona con su link, o el ranking en `/progreso` (en el grupo, en 1 línea).
- **Un nombre** se compara sin mayúsculas ni tildes: primero exacto, luego por apodo (`people.apodos`) y, si no hay, por palabra completa (`javier` encuentra a «Javier Pérez»). Si coinciden varias personas, responde por todas.
- **En `/azar`**, el número es el rating: `/azar 1700`, `/azar Mateo 1700`.

**Quién ve a quién:**

- Un alumno ve solo a su cohorte. Si es individual (cohorte sin grupo), solo a sí mismo; si escribe en el grupo de otra cohorte, también.
- El coach puede nombrar a cualquiera de sus cohortes activas; en un grupo se busca primero en la cohorte de ese grupo. Con `todos`, en un grupo ve la cohorte de ese grupo (si no es de ninguna, se le pide que pregunte por privado), y por privado todas, cada una con su nombre.

Una lista recién asignada ya sirve para `/siguiente`, `/azar` y `/start`: `npm run persona -- … --lista` la copia en D1 en ese momento. `/progreso` también contesta: hasta el primer corte, el cron lee esas listas cada 5 minutos (`people.avance_json`). La racha y el reporte se miden desde el primer corte.

Los datos son de hace unos minutos: el cron lee cada 5 minutos las listas sin terminar (`people.hoy_json`), menos de 3 a 7 de la mañana, para no gastar las horas gratis de Render. La respuesta dice a qué hora se leyeron, o de qué corte son si no se pudo; las de 1 línea del grupo no lo dicen. El día en curso suma resueltos pero todavía no se debe. La racha y el reporte se miden con los cortes. Si la respuesta pasa de 4096 caracteres (el límite de Telegram), se corta entre personas y lo avisa.

También llegan pedidos en lenguaje natural: «maestro, ¿qué le toca a cada uno?» lo entiende pacha-rag, que devuelve `/siguiente todos`, y el hub lo reenvía aquí como si la persona lo hubiera escrito. Diseño: [`docs/PLAN-maestro-listas.md`](docs/PLAN-maestro-listas.md).

## Reporte privado (B5)

Sale junto con el mensaje del grupo (de lunes a viernes), con plantillas y sin LLM: cómo le fue en el período, racha o días sin resolver, cuánto le falta para ir al día y su próximo problema con link.

- **Modo activo:** solo a quien ya le escribió al bot por privado (`people.inicio_privado`, se marca con cualquier comando en privado; Telegram no deja que el bot escriba primero) y no hizo `/silencio`.
- **Modo ensayo:** todos van al coach con `🔒 Privado para <nombre>:` delante, para revisarlos.
- **Lista terminada:** aviso al coach para que arme otra (`npm run persona -- editar <id> --lista <token>`). Sale del ranking después de ese mensaje y vuelve en el primer corte con la lista nueva, que se mide aparte: ese día cuenta como el primero, y la racha y el ritmo empiezan de nuevo.
- **Otra lista sin haber terminado la anterior:** igual, se mide aparte desde su primer corte (se nota porque la mayoría de lo resuelto antes no está en la nueva; si no había resuelto nada, el ritmo sigue contando desde el día 1).
- **Si todos terminaron,** no se manda nada hasta que alguien reciba otra lista.
- **Si el hub rechaza el mensaje del grupo** (429 o 5xx), se reintenta cada 5 minutos durante media hora.
- **Empezar de cero** (listas nuevas con las viejas a medias): `npm run persona -- editar <id> --lista <token>` a cada uno y `npm run cohorte -- editar <id> --inicio <hoy>`. Los cortes anteriores a `fecha_inicio` dejan de contar, sin borrarse; hasta el primer corte nuevo, `/progreso` muestra lo último que leyó el cron.

Secrets (`npx wrangler secret put …`): `GROQ_API_KEY`, `HUB_API_KEY`, `HUB_CALLBACK_SECRET`, `HUB_URL`.

## Personas

Las personas viven solo en la D1 remota. El repo no tiene datos reales: la migración `0002` siembra una cohorte de ejemplo.

```bash
npm run persona -- listar [--cohorte 1]
npm run persona -- agregar --nombre Ana --lista <token de contest-generator> --cf <handle> --vjudge <handle> --telegram <user id>
npm run persona -- editar 4 --nombre Anita          # cualquier campo de agregar
npm run persona -- editar 4 --apodos Ani,Nita       # también responde a esos nombres (reemplaza los anteriores)
npm run persona -- quitar 4 --confirmar              # borra también sus snapshots
npm run cohorte -- listar
npm run cohorte -- crear --nombre Ana --inicio 2026-12-07 --sin-envio 0,6 --modo activo --coach-de 1   # sin grupo: solo reportes privados
```

`--telegram` le pide al hub (`npm run contact` en `../pacha-hub`, o en `PACHA_HUB_DIR`) la dirección opaca `ct_…` del chat privado de esa persona y la guarda en `people.address`; pacha-coach nunca guarda el id de Telegram. Con `--local` todo va a la D1 local (y al hub local).

`npm run bienvenida -- [--cohorte 1] [--enviar]` arma el mensaje de arranque con las personas de la cohorte en D1 y sus listas de hoy. Para enviarlo lee `HUB_URL` y `HUB_API_KEY` de `.dev.vars`.

## Levantar todo desde cero

Hacen falta una cuenta de Cloudflare (`npx wrangler login`), un bot de Telegram creado con @BotFather y una cuenta de Groq. Los tres repos van uno al lado del otro: `pacha-hub/`, `pacha-coach/`, `pacha-rag/`.

1. **Hub** (en `pacha-hub/`):
   ```bash
   npm install
   npx wrangler d1 create pacha-hub          # copia el database_id a wrangler.jsonc
   npm run db:migrate                        # la 0002 trae chat_id de ejemplo: cámbialos con `npm run route`
   npx wrangler secret put BOT_TOKEN_COACH   # y BOT_TOKEN_ALERTAS si usas el canal de alertas
   npm run deploy
   npx wrangler secret put PUBLIC_URL        # la URL que imprimió el deploy: https://pacha-hub.<tu-subdominio>.workers.dev
   ```
   El cron registra los webhooks de los bots en menos de 10 minutos.
2. **Coach** (en `pacha-coach/`):
   ```bash
   npm install
   npx wrangler d1 create pacha-coach        # copia el database_id a wrangler.jsonc
   npm run db:migrate                        # crea la cohorte de ejemplo
   npm run deploy                            # anota la URL: https://pacha-coach.<tu-subdominio>.workers.dev
   ```
3. **Cliente del hub para el coach** (en `pacha-hub/`):
   ```bash
   npm run client:add -- pacha-coach --recibe --callback https://pacha-coach.<tu-subdominio>.workers.dev/hub/callback --opaco
   ```
   Imprime una key `ph_…` y un secreto HMAC, una sola vez. En `pacha-coach/`: `npx wrangler secret put HUB_API_KEY` (la key), `HUB_CALLBACK_SECRET` (el HMAC), `HUB_URL` (la URL del hub) y `GROQ_API_KEY`. Copia los mismos valores a `.dev.vars` para los scripts.
4. **Grupo y rutas** (en `pacha-hub/`): agrega el bot al grupo y saca el chat_id del grupo (por ejemplo, de los logs del hub al escribirle). Luego:
   ```bash
   npm run route -- pacha-coach --chat <chat_id del grupo>
   npm run route -- pacha-coach --privados
   npm run route -- pacha-coach --comandos start,info,progreso,siguiente,azar,silencio,nombre --orden 0
   npm run contact -- pacha-coach --chat <chat_id del grupo>     # → ct_… del grupo
   npm run contact -- pacha-coach --chat <tu user id>            # → ct_… de tu privado
   ```
   En `pacha-coach/`, guarda esas direcciones en la cohorte:
   `npx wrangler d1 execute pacha-coach --remote --command "UPDATE cohorts SET name = '<grupo>', group_address = 'ct_…', coach_address = 'ct_…' WHERE id = 1"`.
5. **Personas:** quita las de ejemplo (`npm run persona -- quitar 1 --confirmar`, 2 y 3) y agrega las reales con `npm run persona -- agregar …`.
6. Revisa en modo `ensayo` (todo va al coach) y, cuando esté bien, `UPDATE cohorts SET modo = 'activo'`.

pacha-rag es opcional: ver su README.

## Deploy

Un push a `main` corre tipos y tests y, si pasan, aplica las migraciones de D1 y despliega (`.github/workflows/deploy.yml`; un cambio solo en `.md` no despliega). Para repetirlo sin un commit: `gh workflow run deploy.yml`.

El repo necesita dos secretos de GitHub: `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN` (permisos: Workers Scripts y D1 para editar; Workers R2, Vectorize y Account Settings para leer). Los secretos del bot no van ahí: viven en Cloudflare (`npx wrangler secret put …`).

## AI Diligence Statement

In developing pacha-hub, pacha-coach and pacha-rag, the three services behind a Telegram bot for a competitive programming training group, I collaborated extensively with Claude (Anthropic), mainly Claude Opus 5.5, through Claude Code.

The base for this project came from:
- My idea, goals and specifications, drawn from coaching this group
- The PachaBook, my thesis and the sources it cites, which form the knowledge base of the question-answering bot
- contest-generator, my existing problem-list app

Claude assisted with architecture proposals, planning, code, tests, database design, deployment, documentation, message templates and diagrams. I defined the specifications, made the design decisions (including architecture, tone of the messages, schedules and providers), tested the bot in Telegram and reviewed the message phrases. I did not review all of the code line by line; its correctness relies mainly on automated tests, which were also written with AI assistance, and on my testing of the bot's behavior.

The bot itself also uses AI at runtime: Claude Haiku 5.5 (Anthropic) and open-weight models served by Groq and Cloudflare Workers AI write daily messages and answers, which are not reviewed by a person before being sent. They can be wrong.

While AI assistance was instrumental, I maintain full responsibility for this project, its behavior and how it treats the people who use it. This disclosure is made in the spirit of transparency.
