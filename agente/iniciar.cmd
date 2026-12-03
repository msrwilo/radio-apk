@echo off
rem Desde la etapa U (3 dic 2026) el agente lo maneja el icono de la bandeja. Esta tarea vieja solo abre la bandeja.
start "" wscript.exe "%~dp0bandeja\Abrir bandeja de la radio.vbs" -inicio
