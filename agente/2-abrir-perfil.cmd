@echo off
cd /d "%~dp0"
echo Se abre Edge con un perfil aparte. Instala tu bloqueador de anuncios y CIERRA la ventana.
node prueba-corta.mjs --abrir-perfil
pause
