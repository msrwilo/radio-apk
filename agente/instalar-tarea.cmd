@echo off
if "%~dp0"=="" exit /b 1
echo %~dp0| findstr /b "\\\\" >/dev/null && (echo. & echo ERROR: este archivo esta corriendo desde una carpeta de RED ^(%~dp0^). & echo Copia la carpeta radio-agente al disco de ESTA computadora ^(por ejemplo C:\radio-agente^), & echo abre esa copia y ejecuta instalar-tarea.cmd desde ahi. & pause & exit /b 1)
cd /d "%~dp0"
schtasks /Create /TN "RadioAgente" /TR "\"%~dp0iniciar.cmd\"" /SC ONLOGON /DELAY 0000:30 /F
if errorlevel 1 (echo. & echo Si dice "Acceso denegado": clic derecho en este archivo y "Ejecutar como administrador".) else (echo. & echo Listo: el agente arrancara solo 30 segundos despues de iniciar sesion. Bitacora: registro.log)
pause
