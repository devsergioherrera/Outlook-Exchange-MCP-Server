# TASKS — ews-outlook-mcp

Pendientes para siguientes iteraciones del servidor MCP y de la skill que lo usa.

## Instalación para Tatiana Arroyo (próxima instalación)

- [ ] **Bloqueante: el instalador actual es solo Windows.** `setup.ps1` + `Instalar.bat` usan
  PowerShell y `%APPDATA%\Claude\claude_desktop_config.json`. Tatiana tiene una **MacBook Air**
  (macOS) — hace falta un instalador equivalente en shell (`setup.sh` + doble-click vía `.command`
  o similar), que:
  - detecte Node.js instalado (`node -v`)
  - corra `npm install` y `npm run build`
  - pida las credenciales EWS y escriba `.env`
  - registre el servidor en `~/Library/Application Support/Claude/claude_desktop_config.json`
    (ruta distinta a Windows) usando el mismo merge JSON que ya hace `setup.ps1`, pero en bash/jq
    o node.
  - Nota: `--openssl-legacy-provider` también aplica en macOS (mismo problema NTLMv2/MD4 en Node
    17+), así que el flag se mantiene igual en el `args` del config.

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
