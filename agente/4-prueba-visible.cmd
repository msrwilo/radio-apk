@echo off
cd /d "%~dp0"
echo Prueba con Edge A LA VISTA: puedes usar la ventana. Cierra esta ventana negra o pulsa Ctrl+C para parar.
node prueba-corta.mjs --visible --minutos=10
echo.
pause
