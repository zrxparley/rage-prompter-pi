#!/usr/bin/env bash
# RAGE-PROMPTER for Pi — installer
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_DST="${HOME}/.agents/skills/rage-prompter"
EXT_DST="${HOME}/.pi/agent/extensions/rage-prompter.ts"
STATE_DIR="${HOME}/.pi/agent/rage-prompter"

mkdir -p "$(dirname "$SKILL_DST")" "$(dirname "$EXT_DST")" "${STATE_DIR}/sounds"

rm -rf "$SKILL_DST"
cp -R "${REPO_DIR}/skill" "$SKILL_DST"
cp "${REPO_DIR}/extension/rage-prompter.ts" "$EXT_DST"
cp "${REPO_DIR}/sounds/"*.wav "${STATE_DIR}/sounds/"

echo "✅ skill  → ${SKILL_DST}"
echo "✅ 扩展   → ${EXT_DST}"
echo "✅ 音效   → ${STATE_DIR}/sounds"
echo
echo "在 pi 里执行 /reload（或开新会话）后生效："
echo "  /rage:settings         设置面板（首次启动会自动询问）"
echo "  /rage <你的 prompt>    重写成 rant 并执行"
