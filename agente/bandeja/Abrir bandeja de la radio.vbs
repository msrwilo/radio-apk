' Abre el icono de La Fortaleza Radio en la bandeja, sin ventana de consola. Con "-inicio" respeta "Arrancar con Windows".
Set sh = CreateObject("WScript.Shell")
carpeta = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
extra = ""
If WScript.Arguments.Count > 0 Then extra = " " & WScript.Arguments(0)
sh.Run "powershell -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & carpeta & "\Radio-Bandeja.ps1""" & extra, 0, False
