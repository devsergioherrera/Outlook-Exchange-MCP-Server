# TASKS — ews-outlook-mcp

Pendientes para siguientes iteraciones del servidor MCP y de la skill que lo usa.

## Instalación para Tatiana Arroyo (próxima instalación)

- [x] **Instalador macOS creado** (`setup.sh` + `Instalar.command`, commit `4967a28`): detecta
  Node.js, corre `npm install`/`npm run build`, pide credenciales EWS y escribe `.env`, registra
  el servidor en `~/Library/Application Support/Claude/claude_desktop_config.json`. `.gitattributes`
  fuerza LF para evitar corrupción CRLF al checkoutear desde Windows.
  - Contexto clave: Tatiana **no sabe nada de IA/Claude y no le interesa aprender** — el
    instalador debe ser 100% "doble clic y listo" (3 prompts de credenciales una sola vez), y una
    vez instalado el flujo diario no debe requerir que ella entienda qué es un MCP server ni
    interactúe con Claude directamente más allá de abrir la app.
  - [ ] Pendiente de validar: probar `Instalar.command` en un Mac real (o pedirle a Tatiana que lo
    ejecute) antes de darlo por cerrado — no se ha verificado en macOS, solo se validó la sintaxis
    bash y el flujo lógico.

## Mejoras al servidor / a la skill (ideas del usuario, sin implementar aún)

- [ ] **Adjuntos que el modelo no puede leer**: definir qué pasa cuando un correo entrante trae
  adjuntos en formatos que Claude no puede leer directamente (ej. .dwg, .zip, binarios propietarios).
  Hoy `ews_get_message` no expone adjuntos en absoluto — falta decidir si se agrega un tool
  `ews_get_attachment` y cómo se le avisa al usuario que ese adjunto no se puede interpretar.
- [ ] **Aprender el estilo de redacción de correos preguntando al usuario**: cuando el usuario pida
  redactar una respuesta y no esté claro el tono/formato, la skill debería poder preguntarle
  directamente ("¿así lo redactas normalmente?") en vez de asumir un estilo genérico.
- [ ] **Aprender el estilo de redacción mirando el historial de enviados**: hoy no hay tool para
  listar/leer la carpeta de Enviados (`sentitems`). Se necesitaría un `ews_list_sent` (análogo a
  `ews_list_inbox` pero sobre `sentitems`) para que la skill pueda leer ejemplos reales de cómo
  la persona redacta y así calibrar tono, firma, nivel de formalidad, etc.
- [ ] **Que la skill vaya aprendiendo con el tiempo cómo redacta correos la persona**: una vez
  exista una forma de observar el estilo (preguntando o leyendo enviados), falta un mecanismo para
  persistir ese aprendizaje entre sesiones — probablemente como memoria de tipo `user`/`feedback`
  (ver sistema de memoria), no hardcodeado en la skill genérica.
- [ ] **Siempre mostrar el borrador antes de enviar, sin excepción**: reforzar esto como regla
  explícita de la skill de correos (o de las instrucciones del servidor), no solo como práctica
  que el agente sigue por buen criterio — para que sea consistente sin importar quién la use.
