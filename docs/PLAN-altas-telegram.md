# Registrar cuentas y crear listas desde Telegram

Propuesta del 23 dic 2026. Estado: **sin implementar**, falta decidir quién puede crear listas.

## Cómo es hoy

| Qué | ¿Depende de la compu del coach? |
|---|---|
| Hablarle a Maestro por privado | No. El hub manda todos los privados del bot a pacha-rag, sin registro. Tope: 10 preguntas por hora por persona |
| Crear una lista | No. Se hace en la web de contest-generator (Render), con usuario y contraseña |
| Registrar a un alumno o cambiarle la lista | **Sí**: `npm run persona` y `npm run cohorte`, que escriben en D1 con wrangler |

## Fase 1: registro desde Telegram

Solo pacha-coach, más una migración del hub que da de alta los comandos. Todos son solo para el coach (`cohorts.coach_address`) y por privado.

1. Alguien nuevo escribe `/start`. pacha-coach guarda su dirección opaca (ya llega como `remitente`) en una tabla `solicitudes` y le avisa al coach: «Ana escribió /start. Para registrarla: `/alta 12 Ana <link de su lista>`».
2. `/alta 12 Ana <link>` lee la lista para comprobar que el link sirve, crea su cohorte individual (sin grupo, empieza hoy, misma hora que las demás) y le escribe a Ana que ya está.
3. `/lista Ana <link>` le cambia la lista. La nueva empieza a contar en el siguiente corte.

Quien no se registra puede seguir hablando con Maestro igual que hoy.

## Fase 2: crear la lista desde Telegram

`/crearlista Ana 1600x7 1700x7 1800x7` usa los handles de Ana, genera la lista en contest-generator y se la asigna.

- contest-generator necesita una ruta nueva para servicios, con una clave propia: las de hoy piden la sesión de la web. Esa clave va en Render y en los secretos de pacha-coach.
- Generar 35 problemas para un handle tardó 5,7 s en local. Render además duerme tras 15 min sin uso, así que el bot contesta «la estoy armando» y manda el link cuando termina.
- `/alta` tiene que aceptar también los handles de Codeforces y vjudge.

## Por decidir

Quién puede crear listas: solo el coach (recomendado), o cualquiera con un tope, por ejemplo una por semana. Con la segunda opción, desconocidos usarían contest-generator y las APIs de Codeforces y vjudge a nombre del coach.
