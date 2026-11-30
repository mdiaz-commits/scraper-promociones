@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Scraper Unificado - Garis + Scorpion
color 0A

echo ============================================================
echo   SCRAPER UNIFICADO: GARIS + SCORPION
echo   %DATE% %TIME%
echo ============================================================
echo.

cd /d "%~dp0" || exit /b 1

set "NODE_GLOBAL=node"
where node.exe >nul 2>&1
if errorlevel 1 (
  set "NODE_GLOBAL=%ProgramFiles%\nodejs\node.exe"
  if not exist "%ProgramFiles%\nodejs\node.exe" (
    echo [ERROR] Instala Node.js LTS para ejecutar los scrapers.
    pause
    exit /b 1
  )
)

if not exist "Garis\node_modules\playwright\package.json" (
  pushd "Garis" || exit /b 1
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    popd
    pause
    exit /b 1
  )
  popd
)

"%NODE_GLOBAL%" "%~dp0ejecutar_todo.js"
set "RESULTADO=%ERRORLEVEL%"
echo.
echo Salidas junto a este archivo: Capturas_Garis, Promociones_Scorpion y Promociones_Unificadas.
echo Codigo de salida: %RESULTADO%
pause
exit /b %RESULTADO%
