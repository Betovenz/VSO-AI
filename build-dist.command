#!/bin/bash
# ShopFlowV1 — build the obfuscated Mac extension into extension-mac-dist/
# Double-click in Finder, or run:  bash build-dist.command
# (first time only:  chmod +x build-dist.command)
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  ไม่พบ Node.js — ติดตั้ง Node.js 22 ขึ้นไปก่อน: https://nodejs.org"
  echo
  read -n 1 -s -r -p "กด Enter เพื่อปิด..."
  exit 1
fi

if [ ! -d "node_modules/javascript-obfuscator" ]; then
  echo
  echo "  กำลังติดตั้ง javascript-obfuscator (ครั้งแรกครั้งเดียว)..."
  echo
  npm install --no-save javascript-obfuscator@4.1.1
fi

node build-dist.mjs extension-mac extension-mac-dist

echo
read -n 1 -s -r -p "เสร็จแล้ว กด Enter เพื่อปิด..."
echo
