# «Maestro» responde sobre las listas de problemas

Propuesta e implementación del 23 dic 2026. Es el diseño: si algo no coincide con el código, vale el código.

Lo que cambió al implementarlo:

- **Preguntas de consejo.** «¿Qué me falta para ser experto?» o «soy nuevo, ¿con qué problema empiezo?» no son pedidos de lista, y al principio Haiku las confundía. Se sacan con un filtro (`META` en `src/listas.ts`) y con la descripción de la herramienta. Medido con Haiku real: 0 confusiones en 99 mensajes que no piden listas y 93 de 95 pedidos con el comando exacto.
- **Sin turno no se llama a Haiku** (`quedaTurno`): si no, quien ya gastó sus preguntas seguiría gastando el presupuesto de todos.
- **La ruta de `/azar`** la da la migración `0008` del hub, no un paso a mano.
- **Desconocidos.** El coach recibe aviso solo con `/start`, no con cada pedido a Maestro.

## Qué se quiere

| Alguien escribe | Maestro responde |
|---|---|
| maestro, ¿qué problema le falta a cada uno? | el próximo problema de cada persona, con link |
| maestro, dame el siguiente | su próximo problema |
| maestro, dame uno al azar / uno random de 1700 | uno sin resolver de su lista |
| maestro, ¿cuántos me faltan? / ¿cómo va Mateo? | el avance de esa persona |

## Decisión

Sí, es tool use con Haiku, en su forma más corta: **Haiku solo elige la herramienta y sus parámetros; el texto lo escribe pacha-coach.** No hay segunda llamada para redactar.

La herramienta no lee datos: se traduce a un comando (`/azar 1700`) que pacha-rag le devuelve al hub, y el hub se lo pasa a pacha-coach como si la persona lo hubiera escrito.

```
«maestro, dame uno al azar»
   Telegram → hub → pacha-rag ── Haiku elige: consultar_lista {que: azar, quien: yo}
                 ◄── {"comando": "/azar", "texto": "respaldo"}
              hub → pacha-coach   (recibe "/azar", con el remitente de siempre)
                 ◄── {"texto": "🎲 Mateo: 2267E · Clean Substrings (2000) …"}
   Telegram ◄ hub
```

### ¿Lo tiene que hacer pacha-rag?

Solo entender el pedido. Cada servicio sigue con lo suyo:

| Repo | Qué cambia | Por qué ahí |
|---|---|---|
| pacha-coach | `/siguiente` y `/progreso` aceptan `todos` o un nombre; comando nuevo `/azar` | tiene las listas y sabe quién es quién |
| pacha-hub | acepta `{"comando": …}` en la respuesta de un cliente y lo reenvía al dueño del comando | ya sabe a quién va cada comando |
| pacha-rag | filtro de palabras + 1 llamada a Haiku con la herramienta | ya recibe todo lo que dice «maestro» y tiene la API key |

### Por qué no otras opciones

- **pacha-rag consulta directo a pacha-coach:** las direcciones `ct_…` son distintas para cada cliente del hub, así que pacha-rag no puede decirle a pacha-coach quién escribe. Habría que cruzar identidades y sumar otra autenticación.
- **pacha-rag lee la D1 de pacha-coach:** el mismo problema de identidad, y quedan dos repos atados al mismo esquema.
- **Haiku redacta con los datos (ciclo completo de tool use):** una llamada más, más espera, y puede inventar un problema o un link.
- **Solo regex, sin Haiku:** no separa «dame un problema random» de «¿me conviene hacer problemas random?».

## Desarrollo

Se despliega en este orden. Cada paso funciona solo y no rompe lo anterior.

### 1. pacha-coach: los comandos

En `src/core/comandos.ts` y `src/comandos.ts`:

- `/siguiente [todos | nombre]`
- `/progreso [todos | nombre]`
- `/azar [todos | nombre] [rating]`

Reglas:

- Sin argumento, todo sigue como hoy: responde sobre quien escribe.
- El rating es el argumento numérico; lo demás es el nombre. La comparación de nombres ignora mayúsculas y tildes.
- Solo se ven personas de la **misma cohorte** de quien escribe. Un alumno individual (cohorte sin grupo) solo se ve a sí mismo.
- El coach no tiene lista: si no dice de quién, se responde con `todos`. Puede nombrar a alguien de cualquiera de sus cohortes activas. En un grupo, `todos` es la cohorte de ese grupo (`group_address = u.chat`). Por privado, `todos` son todas sus cohortes activas, separadas por nombre de cohorte.
- `/siguiente` y `/azar` devuelven **siempre el link** del problema, también con `todos` o un nombre, en grupo y por privado.
- Nombre que no existe: `No conozco a «X». Están: Andrea, Salomon, Mateo.`
- Rating sin pendientes: `Ya no te queda ninguno de 1700. Te quedan de: 1800, 1900.`

`PersonMetrics` trae `siguiente` pero no los pendientes: agregar `pendientes: Item[]` en `src/core/metrics.ts` (los ítems sin resolver). `siguiente` pasa a ser `pendientes[0] ?? null`.

El azar entra como parámetro para que los tests sean fijos:

```ts
export function alAzar(p: PersonMetrics, rating: string | null, rnd: () => number = Math.random): Item | null {
  const xs = rating ? p.pendientes.filter((i) => i.label === rating) : p.pendientes;
  return xs[Math.floor(rnd() * xs.length)] ?? null;
}
```

Respuesta de `/siguiente todos`:

```
📋 Próximo problema de cada uno
Andrea (faltan 24): 2267F1 · XOR T… (1700)
https://codeforces.com/contest/2267/problem/F1
Mateo (faltan 33): …

(corte de las 21:00 del martes)
```

### 2. pacha-hub: delegar en un comando

En `src/webhook.ts`:

1. `forward` lee también `data.comando` (string) y lo devuelve junto a `reply`.
2. En `processUpdate`, si un resultado trae `comando`: sacar el nombre con `commandOf`, buscar su dueño en `command_routes` y llamar `forward` a ese cliente con el comando como texto.
3. La respuesta final es la del dueño del comando. Si no contesta o falla, se usa el `texto` que vino junto al `comando`.

Límites: **un solo salto** (si la segunda respuesta trae `comando`, se ignora), solo comandos con fila en `command_routes`, y nunca de vuelta al cliente que delegó.

Después, una migración que sume `/azar` a `bot_commands` (menú de Telegram, privado y grupo) y le dé dueño en `command_routes`. Documentar `comando` en el README.

### 3. pacha-rag: entender el pedido

Archivo nuevo `src/listas.ts`, con dos partes.

**Filtro de palabras**, para no llamar a Haiku en cada mensaje:

```ts
export const PARECE_LISTA =
  /(?<![\p{L}])(problemas?|ejercicios?|listas?|siguientes?|pr[oó]xim[oa]s?|faltan?|pendientes?|avances?|progreso|racha|ranking|azar|random|aleatorio|toca|resolvi[oó]|resuelto|(?:c[oó]mo|qui[eé]n) (?:va|van|voy|vamos))(?![\p{L}])/iu;
```

**La herramienta:**

```ts
const TOOL: Anthropic.Tool = {
  name: "consultar_lista",
  description:
    "Consulta la lista personal de problemas de Codeforces que el coach le asignó a cada alumno. " +
    "Úsala solo si piden un dato de esas listas: el siguiente problema, uno al azar, cuántos faltan o cómo va alguien. " +
    "No la uses para consejos de entrenamiento (cuántos problemas hacer, qué tipo conviene) ni para resolver o explicar un problema.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      que: { type: "string", enum: ["siguiente", "azar", "progreso"], description: "progreso: cuántos lleva, cuántos le faltan, cómo va" },
      quien: { type: "string", description: "'yo' si habla de sí mismo o no dice de quién; 'todos' si habla del grupo o de cada uno; si no, el nombre tal como lo escribió" },
      rating: { type: "string", description: "Solo para azar: el rating pedido, por ejemplo 1700. Vacío si no lo dice." },
    },
    required: ["que", "quien", "rating"],
    additionalProperties: false,
  },
};
```

La llamada: `claude-haiku-5-5`, `max_tokens: 200`, `thinking: {type: "disabled"}`, `effort: "low"` (igual que en `llm.ts`) y `tool_choice` en `auto`. Pasa por `estado.reservar` / `ajustar` para respetar el presupuesto.

- `stop_reason === "tool_use"` → armar el comando y responder `{comando, texto}`.
- Cualquier otra cosa (sin herramienta, sin cupo, error) → el mensaje sigue su camino de hoy.

Armar el comando con cuidado, porque `quien` es texto libre: dejar solo letras, espacios, guion y apóstrofo, máximo 20 caracteres; `rating` solo si son 3 o 4 dígitos.

**Dónde va en `contestar`:** después de `normalizar` y **antes de `clasificar`**. Si va después, el router de charla puede quedarse con «dame un problema» y, en el grupo, un pedido sin signo de pregunta puede terminar en silencio. Los mensajes que caen en `reglaFija` («resuélveme el problema A») se saltan este paso. Si Haiku elige la herramienta, se cobra un turno con `permitirPregunta`.

Dos detalles más:

- `contestar` hoy devuelve `string | null` y `responder` arma `{texto}`: ampliar el tipo para que pueda llevar `comando`.
- Guardar la consulta con `ruta: "lista"`, el comando y los tokens, para revisarla en los logs.

`texto` de respaldo: `No encontré tu lista. Si entrenas con Pacha, escríbeme /start por privado.`

## Costo

Unos 890 tokens de entrada y 65 de salida por llamada, medidos: cerca de US$0,0001 con los precios de Haiku 5.5 (US$0,10 y US$0,50 por millón). De los 349 mensajes de evaluación de pacha-rag que el bot debe responder, 30 pasan el filtro (9 %), así que la mayoría no paga nada extra.

## Pruebas

1. **pacha-coach:** `todos`, nombre con y sin tilde, nombre que no existe, rating agotado, lista terminada, coach, no registrado, y que una cohorte no vea a otra.
2. **pacha-hub:** delega y manda una sola respuesta; ignora el segundo salto; comando sin ruta → `texto` de respaldo; pacha-coach caído → respaldo.
3. **pacha-rag:** con Haiku simulado, arma bien el comando; sin herramienta sigue al RAG; con error sigue al RAG.
4. **Haiku real:** `node scripts/evaluar-listas.mjs` en pacha-rag. Meta: 0 falsos positivos y al menos 90 % de comandos exactos. Conviene correrlo cada vez que se toque el filtro o la descripción de la herramienta.
5. **En Telegram:** los cuatro ejemplos de la tabla de arriba, en el grupo y por privado.

## Lo que queda fuera de esta versión

- **Datos al momento.** Se usa el corte diario, igual que `/siguiente` hoy: lo resuelto después puede aparecer como pendiente, y la respuesta dice de cuándo es el corte. Refrescar la lista puede tardar de 30 a 60 s si Render está dormido.
- **Seguimiento** («¿y otro?»). La memoria corta de pacha-rag solo guarda respuestas del RAG.
- **Redacción con LLM.** Si las plantillas se sienten secas, se agrega después sin tocar esta arquitectura.
