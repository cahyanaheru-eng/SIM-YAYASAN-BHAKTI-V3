#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-3000}"

if ! command -v node >/dev/null 2>&1; then
  echo "[PERHATIAN] Node.js belum terpasang. Pasang Node.js LTS (v22+) terlebih dahulu."
  exit 1
fi

if [ -f "./SPJ_MIFTAHUL_ULUM/storage/spj_miftahul_ulum_2026.db" ]; then
  export SPJ_STORAGE_DIR="$(pwd)/SPJ_MIFTAHUL_ULUM/storage"
elif [ -f "./storage/spj_miftahul_ulum_2026.db" ]; then
  export SPJ_STORAGE_DIR="$(pwd)/storage"
else
  export SPJ_STORAGE_DIR="$(pwd)/SPJ_MIFTAHUL_ULUM/storage"
fi

if [ ! -d "./node_modules/express" ] || [ ! -d "./node_modules/qrcode" ]; then
  echo "[PROSES] Memasang paket runtime server..."
  npm install --omit=dev --legacy-peer-deps --no-audit --no-fund
fi

if command -v ufw >/dev/null 2>&1; then
  if ufw status 2>/dev/null | grep -qi "Status: active"; then
    echo "[INFO] Pastikan port $PORT dibuka jika klien LAN terblokir: sudo ufw allow ${PORT}/tcp"
  fi
fi

echo "============================================================================"
echo "  SERVER INDUK AKTIF - SPJ BOS MADRASAH DINIYAH & PKBM MIFTAHUL ULUM"
echo "  Database : $SPJ_STORAGE_DIR"
echo "  Lokal    : http://localhost:$PORT"
for ip in $(hostname -I 2>/dev/null || true); do
  if [[ "$ip" != 127.* && "$ip" != *:* ]]; then
    echo "  Klien LAN/HP -> http://${ip}:${PORT}"
  fi
done
echo "============================================================================"

export NODE_ENV=production
export NODE_NO_WARNINGS=1
export PORT="$PORT"
if [ -f "./dist-server/server.mjs" ]; then
  exec node ./dist-server/server.mjs
else
  exec npx tsx server.ts
fi
