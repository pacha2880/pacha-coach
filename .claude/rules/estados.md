---
paths:
  - "src/**/*.ts"
---

# El bot no afirma lo que sus datos no saben

Casi todos los bugs de este repo son el mismo: un estado poco común da 0, `null`, vacío o un dato viejo, y el bot lo dice como un hecho («no te queda nada», «2/10», «nadie resolvió»).

Al tocar una métrica, un comando o una frase, pregúntate qué dice en cada estado y prueba en `test/` los que apliquen:

- **Lista:** sin asignar, sin su primer corte, cambiada a medias, terminada (hoy, antes o en fin de semana), corta (10, no 35).
- **Lectura:** no se pudo leer hoy, o la de otro del grupo; resolvió después del último corte.
- **Día:** el primero, lunes (cubre 3 días), con avance pero sin llegar a la meta.

«No sé» no es 0: si falta el dato, dilo o calla. «Todos» y «nadie» exigen haber leído a todos.
