#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "=== Instalador ews-outlook-mcp (macOS) ==="
echo

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js no esta instalado."
  echo "Descargalo (version LTS) desde https://nodejs.org y vuelve a ejecutar este script."
  read -p "Presiona Enter para salir..."
  exit 1
fi

echo "Node.js encontrado: $(node -v)"
echo

echo "Instalando dependencias (npm install)..."
if ! npm install; then
  echo "ERROR: npm install fallo. Revisa el mensaje de arriba."
  read -p "Presiona Enter para salir..."
  exit 1
fi

echo
echo "Compilando el servidor (npm run build)..."
if ! npm run build; then
  echo "ERROR: npm run build fallo. Revisa el mensaje de arriba."
  read -p "Presiona Enter para salir..."
  exit 1
fi

echo
echo "=== Configuracion de credenciales ==="
echo "Estos datos se guardan solo en este equipo, en un archivo .env local."
echo

read -p "URL del Exchange on-prem (ej. https://mail.tuempresa.com): " EWS_HOST
read -p "Usuario de dominio, SIN el dominio (ej. jdoe): " EWS_USERNAME
read -s -p "Contraseña de Active Directory: " EWS_PASSWORD
echo

cat > .env <<EOF
EWS_HOST=$EWS_HOST
EWS_USERNAME=$EWS_USERNAME
EWS_PASSWORD=$EWS_PASSWORD
EOF

echo "Archivo .env creado."
echo

CLAUDE_CONFIG_DIR="$HOME/Library/Application Support/Claude"
CLAUDE_CONFIG_PATH="$CLAUDE_CONFIG_DIR/claude_desktop_config.json"
INDEX_PATH="$SCRIPT_DIR/dist/index.js"

mkdir -p "$CLAUDE_CONFIG_DIR"

echo "Registrando el servidor en Claude Desktop..."
node -e "
const fs = require('fs');
const path = '$CLAUDE_CONFIG_PATH';
let config = {};
if (fs.existsSync(path)) {
  config = JSON.parse(fs.readFileSync(path, 'utf8'));
}
if (!config.mcpServers) config.mcpServers = {};
config.mcpServers['ews-outlook'] = {
  command: 'node',
  args: ['--openssl-legacy-provider', '$INDEX_PATH'],
};
fs.writeFileSync(path, JSON.stringify(config, null, 2));
console.log('Config actualizada en: ' + path);
"

echo
echo "=== Listo ==="
echo "Cierra Claude Desktop por completo (Cmd+Q, no solo la ventana) y vuelve a abrirlo"
echo "para que cargue el nuevo servidor 'ews-outlook'."
echo
read -p "Presiona Enter para salir..."
