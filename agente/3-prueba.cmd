@echo off
cd /d "%~dp0"
echo Prueba de 10 minutos: Edge oculto tocando YouTube. Escucha la radio y NO cierres esta ventana.
node prueba-corta.mjs --minutos=10
echo.
echo Terminado. Copia lo ultimo de prueba-corta.log o dime que viste.
pause
