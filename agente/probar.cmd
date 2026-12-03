@echo off
cd /d "%~dp0"
set /p CLAVE=Clave del agente: 
node probar.mjs --clave=%CLAVE% --q=lofi
pause
