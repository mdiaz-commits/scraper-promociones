@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
set "NODO=node"
where node.exe >nul 2>&1
if errorlevel 1 set "NODO=%ProgramFiles%\nodejs\node.exe"
"%NODO%" "%~dp0ejecutar_todo.js" --solo-homologar %*
set "RESULTADO=%ERRORLEVEL%"
echo Revisa Promociones_Unificadas\resumen_homologacion.json para ver el diagnostico.
pause
exit /b %RESULTADO%
