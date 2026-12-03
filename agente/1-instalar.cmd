@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo No encuentro Node.js. Instala la version LTS desde nodejs.org y vuelve a abrir este archivo. & pause & exit /b 1)
node -v
call npm install
echo.
echo Listo. Sigue con 2-abrir-perfil.cmd
pause
