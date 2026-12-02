' Startet den Discord-Bot eigenstaendig (ohne Zappify) versteckt im Hintergrund.
' Supervisor scripts\standalone.js: Neustart bei Absturz, PID-Datei fuer Zappify, Log logs\standalone.log.
Set fso = CreateObject("Scripting.FileSystemObject")
botDir = fso.GetParentFolderName(WScript.ScriptFullName)
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = botDir
WshShell.Run "node """ & botDir & "\scripts\standalone.js""", 0, False
