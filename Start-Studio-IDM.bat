@echo off
setlocal
cd /d "%~dp0"
title Studio IDM

where node >nul 2>nul
if errorlevel 1 (
  echo [Studio IDM] Node.js bulunamadi.
  echo Lutfen https://nodejs.org adresinden Node.js 20+ kurup tekrar calistirin.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Studio IDM] Ilk kurulum: bagimliliklar yukleniyor...
  call npm install
  if errorlevel 1 (
    echo [Studio IDM] npm install basarisiz oldu.
    pause
    exit /b 1
  )
)

if not exist "bin\yt-dlp.exe" (
  echo [Studio IDM] Medya motorlari ^(yt-dlp, FFmpeg, FFprobe^) hazirlaniyor...
  call npm run setup
  if errorlevel 1 (
    echo [Studio IDM] Medya araclari kurulamadi. Internet baglantinizi kontrol edin.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [Studio IDM] Web arayuzu derleniyor...
  call npm run build
  if errorlevel 1 (
    echo [Studio IDM] Arayuz derlenemedi.
    pause
    exit /b 1
  )
)

echo.
echo [Studio IDM] Baslatiliyor: http://127.0.0.1:3456
echo [Studio IDM] Kapatmak icin bu pencereyi kapatabilir veya Ctrl+C basabilirsiniz.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:3456"
node server/index.mjs
pause
