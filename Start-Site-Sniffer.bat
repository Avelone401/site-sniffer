@echo off
setlocal
cd /d "%~dp0"
title Site Sniffer Kurulum

where node >nul 2>nul
if errorlevel 1 (
  echo [Site Sniffer] Node.js bulunamadi.
  echo Lutfen https://nodejs.org adresinden Node.js 20+ kurup tekrar calistirin.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Site Sniffer] Ilk kurulum: bagimliliklar yukleniyor...
  call npm install
  if errorlevel 1 (
    echo [Site Sniffer] npm install basarisiz oldu.
    pause
    exit /b 1
  )
)

if not exist "bin\yt-dlp.exe" (
  echo [Site Sniffer] Medya motorlari ^(yt-dlp, FFmpeg, FFprobe^) hazirlaniyor...
  call npm run setup
  if errorlevel 1 (
    echo [Site Sniffer] Medya araclari kurulamadi. Internet baglantinizi kontrol edin.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [Site Sniffer] Web arayuzu derleniyor...
  call npm run build
  if errorlevel 1 (
    echo [Site Sniffer] Arayuz derlenemedi.
    pause
    exit /b 1
  )
)

echo [Site Sniffer] Tarayici koprusu kaydediliyor ^(konsolsuz ac/kapat^)...
call node scripts/install-native-host.mjs
if errorlevel 1 (
  echo [Site Sniffer] Uyari: Tarayici koprusu kaydedilemedi, arka plan motoru yine de baslatiliyor.
)

echo [Site Sniffer] Arka planda konsolsuz baslatiliyor...
start "" wscript.exe //nologo "%~dp0Start-Site-Sniffer.vbs"
exit /b 0
