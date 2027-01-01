Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = dir
' Straight to Electron: npm and Node would stay in memory for as long as Jarvis runs.
exe = dir & "\node_modules\electron\dist\electron.exe"
If fso.FileExists(exe) Then
  On Error Resume Next
  shell.Environment("PROCESS").Remove "ELECTRON_RUN_AS_NODE"
  On Error GoTo 0
  shell.Run """" & exe & """ .", 1, False
Else
  shell.Run "cmd /c npm start", 0, False
End If
