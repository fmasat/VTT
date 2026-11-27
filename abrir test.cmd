@echo off
setlocal
title VTT - abrir test
rem Arranca el servidor del VTT desde la carpeta de este archivo y abre http://localhost:3000 en el navegador predeterminado.
cd /d "%~dp0"
set "URL=http://localhost:3000"

where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instala Node.js 20 o superior desde https://nodejs.org y vuelve a intentar.
  pause
  exit /b 1
)

rem Si el servidor ya esta corriendo, solo abre el navegador.
curl -s -o nul "%URL%/api/health" >nul 2>nul
if not errorlevel 1 goto abrir

if not exist "node_modules" (
  echo Instalando dependencias por primera vez, puede tardar unos minutos...
  call npm install
  if errorlevel 1 (
    echo Fallo la instalacion de dependencias.
    pause
    exit /b 1
  )
)

echo Iniciando el servidor en una ventana aparte. Cierra esa ventana para detenerlo.
start "VTT servidor" /d "%~dp0." cmd /k npm run dev

echo Esperando a que el servidor responda...
set /a intentos=0
:esperar
timeout /t 1 /nobreak >nul
curl -s -o nul "%URL%/api/health" >nul 2>nul
if not errorlevel 1 goto abrir
set /a intentos+=1
if %intentos% lss 60 goto esperar
echo El servidor no respondio en 60 segundos. Revisa la ventana "VTT servidor".
pause
exit /b 1

:abrir
start "" "%URL%"
endlocal
exit /b 0
