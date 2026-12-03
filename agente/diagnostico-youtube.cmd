@echo off
cd /d "%~dp0"
echo Cierra el agente antes (comparte el perfil de Edge). Se abrira Edge a la vista.
node diagnostico-youtube.mjs
pause
