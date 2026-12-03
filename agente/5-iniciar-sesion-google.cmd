@echo off
cd /d "%~dp0"
echo === Iniciar sesion en Google con el perfil del agente ===
echo.
echo 1) CIERRA el agente primero ^(su ventana, o el proceso node en el Administrador de tareas^).
echo    Edge no deja abrir el mismo perfil dos veces a la vez.
echo 2) Se abre Edge NORMAL ^(sin el agente^) con el mismo perfil que usa el agente.
echo 3) Inicia sesion en Google en la pagina que se abre. NO actives la sincronizacion de Edge.
echo 4) Abre youtube.com y comprueba que sales con tu cuenta. Luego CIERRA Edge.
echo 5) Vuelve a abrir el agente con iniciar-a-mano.cmd.
echo.
pause
start "" msedge --user-data-dir="%~dp0perfil-edge" --no-first-run https://accounts.google.com/
