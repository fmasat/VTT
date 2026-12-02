@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title VTT - Encounter Builder

rem 1) Node en el PATH (instalacion global)?
where node >nul 2>nul
if not errorlevel 1 goto :node_ok

rem 2) fnm: sus versiones solo existen dentro de la consola donde se activo.
rem    Al abrir el .cmd con doble clic no hay nada activado, asi que lo activamos aqui.
where fnm >nul 2>nul
if errorlevel 1 goto :sin_node
for /f "tokens=*" %%i in ('fnm env --shell cmd') do call %%i
call fnm use 22 --install-if-missing >nul 2>nul
where node >nul 2>nul
if errorlevel 1 goto :sin_node

:node_ok
for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo Node.js %NODE_MAJOR% es demasiado antiguo. Se necesita Node.js 20 o superior ^(recomendado 22^).
  goto :fin
)
if %NODE_MAJOR% GTR 24 (
  echo Aviso: Node.js %NODE_MAJOR% es muy nuevo y better-sqlite3 puede no tener binario. Recomendado: Node 22 ^(fnm use 22^).
)

rem Instala si falta node_modules o si package-lock.json cambio desde la ultima instalacion
rem (p. ej. despues de un git pull que agrega una libreria nueva).
node -e "const f=require('fs');try{process.exit(f.statSync('package-lock.json').mtimeMs>f.statSync('node_modules/.package-lock.json').mtimeMs?1:0)}catch{process.exit(1)}"
if errorlevel 1 (
  echo Instalando o actualizando dependencias...
  call npm install
  if errorlevel 1 goto :fin
)

echo.
echo Iniciando el servidor en http://localhost:3000  ^(Ctrl+C para detenerlo^)
start "" /b cmd /c "timeout /t 4 >nul & start http://localhost:3000"
call npm start
goto :fin

:sin_node
echo No se encontro Node.js en esta consola.
echo - Si usas fnm: ejecuta "fnm install 22" una vez y asegurate de que fnm este en el PATH de Windows.
echo - O instala Node.js 22 LTS desde https://nodejs.org (instalacion global: funciona con doble clic).

:fin
echo.
pause
