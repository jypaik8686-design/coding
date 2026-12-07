#!/usr/bin/env bash
# 아르곤RP 안드로이드 빌드. CI가 이 폴더에서 돌린다 (로컬 PC에는 빌드 도구를 깔지 않는다).
# 결과: out/argon-rp.apk
# 서명: 환경변수 ARGON_KEYSTORE_B64·ARGON_KEY_PASS가 있으면 고정 열쇠로 release 서명,
#       없으면 debug 서명(빌드마다 서명이 바뀌어 새 판을 깔려면 지우고 다시 깔아야 함).
set -euo pipefail
cd "$(dirname "$0")"
RUN="${GITHUB_RUN_NUMBER:-1}"

npm install --no-audit --no-fund

# 웹 파일: 원본 index.html은 그대로 두고, 본 스크립트 앞에 native.js를 끼운다.
rm -rf www out && mkdir -p www out
cp ../index.html native.js www/
python3 - <<'PY'
p = "www/index.html"; s = open(p, encoding="utf-8").read()
assert s.count("<script>") >= 1, "index.html에 <script>가 없다"
s = s.replace("<script>", '<script src="native.js"></script>\n<script>', 1)
open(p, "w", encoding="utf-8").write(s)
PY

[ -d android ] || npx cap add android

# 아이콘: icon.svg → 1024 PNG → 안드로이드 크기별 아이콘
mkdir -p assets
node -e "
const sharp=require('sharp');
(async()=>{
  await sharp('icon.svg').resize(1024,1024).png().toFile('assets/icon-only.png');
  await sharp('icon.svg').resize(1024,1024).png().toFile('assets/icon-foreground.png');
  await sharp({create:{width:1024,height:1024,channels:4,background:'#17140f'}}).png().toFile('assets/icon-background.png');
  await sharp('icon.svg').resize(2732,2732).png().toFile('assets/splash.png');
  await sharp('icon.svg').resize(2732,2732).png().toFile('assets/splash-dark.png');
})().catch(e=>{console.error(e);process.exit(1)});"
npx capacitor-assets generate --android --iconBackgroundColor '#17140f' --splashBackgroundColor '#17140f'

npx cap sync android

# 판 번호: 빌드 번호를 versionCode로 (새 판이 옛 판 위에 깔리게)
G=android/app/build.gradle
sed -i -E "s/versionCode [0-9]+/versionCode ${RUN}/; s/versionName \"[^\"]*\"/versionName \"1.${RUN}\"/" "$G"
grep -E "versionCode|versionName" "$G"

cd android
chmod +x gradlew
if [ -n "${ARGON_KEYSTORE_B64:-}" ] && [ -n "${ARGON_KEY_PASS:-}" ]; then
  echo "$ARGON_KEYSTORE_B64" | base64 -d > "$PWD/argon.p12"
  ./gradlew --no-daemon assembleRelease \
    -Pandroid.injected.signing.store.file="$PWD/argon.p12" \
    -Pandroid.injected.signing.store.password="$ARGON_KEY_PASS" \
    -Pandroid.injected.signing.key.alias=argon \
    -Pandroid.injected.signing.key.password="$ARGON_KEY_PASS"
  rm -f argon.p12
  cp app/build/outputs/apk/release/app-release.apk ../out/argon-rp.apk
  echo "SIGNED=fixed" >> "${GITHUB_ENV:-/dev/null}"
else
  echo "::warning::서명 열쇠(ARGON_KEYSTORE_B64, ARGON_KEY_PASS)가 없어 debug 서명으로 만든다. 새 판을 깔려면 옛 앱을 지워야 한다."
  ./gradlew --no-daemon assembleDebug
  cp app/build/outputs/apk/debug/app-debug.apk ../out/argon-rp.apk
  echo "SIGNED=debug" >> "${GITHUB_ENV:-/dev/null}"
fi
ls -la ../out
