Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = rootDir
sh.Run "node server/index.mjs", 0, False
WScript.Sleep 1200
sh.Run "http://127.0.0.1:3456", 1, False
