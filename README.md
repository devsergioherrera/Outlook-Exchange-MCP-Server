# ews-outlook-mcp

MCP server personal para que Claude lea y gestione tu buzón de Outlook/Exchange
on-prem vía **EWS** (Exchange Web Services) con autenticación **NTLM** — sin
depender de OAuth ni Microsoft 365, pensado para Exchange on-prem puro (sin
Microsoft 365/Graph).

## Herramientas expuestas

- `ews_list_inbox` — lista los mensajes más recientes del Inbox
- `ews_search_inbox` — busca por asunto en el Inbox
- `ews_get_message` — trae el cuerpo completo de un mensaje
- `ews_reply_message` — responde (o responde a todos) un mensaje existente
- `ews_send_message` — redacta y envía un correo nuevo
- `ews_move_message` — mueve un correo a otra carpeta (archivar, etc.)
- `ews_list_calendar` — eventos de calendario entre dos fechas
- `ews_create_event` — crea un evento/reunión en el calendario, con invitados opcionales
- `ews_update_event` — reprograma/edita horario, asunto o lugar de un evento existente
- `ews_add_attendee` — agrega un invitado a un evento ya creado, sin tocar al resto
- `ews_accept_event` / `ews_decline_event` — responde invitaciones de reunión recibidas
- `ews_delete_event` — elimina un evento del calendario (envía cancelación a invitados por defecto)
- `ews_resolve_contact` — busca por nombre en la GAL (libreta corporativa) para obtener el correo antes de invitar
- `ews_today_summary` — no leídos + eventos de hoy, de un vistazo
- `ews_forward_message` — reenvía un correo a nuevos destinatarios con comentario opcional
- `ews_flag_message` — marca/desmarca/completa la bandera de seguimiento de un correo
- `ews_list_folders` — lista las carpetas del buzón (incluye personalizadas) con su conteo de no leídos

## Instalación

```bash
git clone git@github.com:devsergioherrera/Outlook-Exchange-MCP-Server.git
cd Outlook-Exchange-MCP-Server
npm install
npm run build
```

## Instalación para otra persona (ej. no técnica, con Claude Desktop)

Si le vas a pasar este servidor a alguien más (no una copia de tus credenciales,
cada quien usa las suyas), el requisito es que tenga **Node.js** instalado
(https://nodejs.org, versión LTS — instalador oficial firmado, normalmente
pasa políticas corporativas sin problema) y **Claude Desktop** abierto al
menos una vez.

Pasos:

1. Copia toda esta carpeta (sin `node_modules`, sin `.env`, sin `dist`) a su
   equipo — vía zip, USB, lo que sea. `node_modules` y `dist` se regeneran
   solos; `.env` lo escribe él mismo con sus propias credenciales.
2. Doble clic en `Instalar.bat`.
3. El script (`setup.ps1`):
   - Valida que Node.js esté instalado (si no, avisa y corta).
   - Corre `npm install` y `npm run build`.
   - Pide interactivamente su URL de Exchange, usuario y contraseña, y las
     guarda en un `.env` local (nunca se envían a ningún lado, solo quedan
     en ese archivo en su disco).
   - Registra automáticamente el servidor en su
     `%APPDATA%\Claude\claude_desktop_config.json` (crea la entrada
     `mcpServers.ews-outlook` apuntando a `dist\index.js` con el flag
     `--openssl-legacy-provider`), sin que tenga que editar JSON a mano.
4. Le pides que cierre Claude Desktop por completo (incluyendo el ícono de
   la bandeja del sistema) y lo vuelva a abrir.

Nada de esto requiere permisos de administrador ni ejecutar un `.exe` sin
firmar — solo Node.js (firmado, instalador estándar) y un script de
PowerShell local, lo cual suele pasar sin fricción por políticas de TI
corporativas que sí bloquean ejecutables sueltos.

## Configuración de credenciales

**Tú mismo** debes crear el archivo `.env` (nunca pegues tu contraseña en un
chat con un asistente de IA):

```bash
cp .env.example .env
notepad .env
```

Completa `EWS_PASSWORD` con tu contraseña de dominio. El archivo `.env` está
en `.gitignore` y nunca debe subirse a ningún repositorio.

## Registrar el servidor en Claude Code

Agrega esto a tu configuración de MCP servers (`claude mcp add` o el archivo
de config correspondiente). **Requiere el flag `--openssl-legacy-provider`**
(ver "Notas técnicas" más abajo — sin él, la autenticación NTLMv2 falla en
Node 17+ por el hash MD4 deshabilitado en OpenSSL 3.x):

```json
{
  "mcpServers": {
    "ews-outlook": {
      "command": "node",
      "args": ["--openssl-legacy-provider", "C:\\ruta\\a\\Outlook-Exchange-MCP-Server\\dist\\index.js"]
    }
  }
}
```

O bien, desde una sesión interactiva de Claude Code:

```bash
claude mcp add ews-outlook -- node --openssl-legacy-provider C:\ruta\a\Outlook-Exchange-MCP-Server\dist\index.js
```

Reinicia Claude Code para que cargue el nuevo servidor.

## Formato de credenciales en `.env`

- `EWS_HOST`: **solo** el host base de tu Exchange on-prem, ej.
  `https://correo.tuempresa.com` — sin `/EWS/Exchange.asmx` al final
  (node-ews arma esa ruta internamente; si se lo agregas, las llamadas
  fallan con `HTTP 400: Bad Request`).
- `EWS_USERNAME`: **solo** tu nombre de usuario de Windows/dominio, ej.
  `jperez` — sin el dominio (`tuempresa.com\jperez` produce un hash NTLMv2
  incorrecto y Exchange responde `HTTP 401: Unauthorized`; el dominio se
  negocia solo, viene en el challenge NTLM del propio servidor).
- `EWS_PASSWORD`: tu contraseña de dominio, tal cual.

## Notas técnicas (fixes aplicados, no tocar salvo que sepas por qué)

- **Parche a `ntlm-client`** (`patches/ntlm-client+0.1.1.patch`, aplicado
  automáticamente por `npm install` vía `postinstall: patch-package`):
  la librería (sin mantenimiento activo) tiene dos bugs de compatibilidad
  con IIS 10 / Exchange moderno:
  1. `decodeType2Message` recibía el objeto `response` completo en vez del
     string del header `WWW-Authenticate`, y `hasOwnProperty('headers')`
     fallaba silenciosamente sobre ese objeto → todo intento de auth NTLM
     fallaba con el mensaje genérico `"The server didnt respond properly"`.
  2. La regex que extraía el token NTLM exigía que el header *empezara*
     con `NTLM` (`/^NTLM .../`), pero IIS devuelve `WWW-Authenticate` con
     varios esquemas juntos (`NTLM <token>, Negotiate` o
     `Negotiate, NTLM <token>`), así que la regla anclada fallaba según el
     orden. Se quitó el `^`.
- **`--openssl-legacy-provider`**: NTLMv2 depende de MD4, que OpenSSL 3.x
  (el que trae Node 17+) deshabilitó por defecto. Sin este flag, el paso
  final del handshake (`createType3Message`) revienta con
  `error:0308010C:digital envelope routines::unsupported`.

## Notas de seguridad

- El endpoint EWS suele ser `https://<tu-servidor-exchange>/EWS/Exchange.asmx`,
  sobre HTTPS/443 — no lo confundas con otros puertos que tu organización use
  para SMTP u otros servicios del mismo servidor.
- Si tu certificado de Exchange es autofirmado, la conexión HTTPS puede
  fallar por validación de certificado. Si eso pasa, avisa antes de
  deshabilitar la verificación TLS — no es una solución a aplicar por defecto.
- `ews_reply_message` envía correo real de inmediato (`SendAndSaveCopy`). No
  hay confirmación adicional a nivel de este servidor: la confirmación la da
  Claude en el chat antes de invocar la herramienta.
