Set WshShell = CreateObject("WScript.Shell")
strDesktop = WshShell.SpecialFolders("Desktop")
strFolder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)

Set oLink = WshShell.CreateShortcut(strDesktop & "\SPJ BOS Miftahul Ulum (Terbaru).lnk")
oLink.TargetPath = strFolder & "\JALANKAN_APLIKASI_TERBARU.bat"
oLink.WorkingDirectory = strFolder
oLink.Description = "SPJ BOS Madrasah Diniyah & PKBM Miftahul Ulum (Versi Terbaru Lengkap)"
If CreateObject("Scripting.FileSystemObject").FileExists(strFolder & "\SPJ_MIFTAHUL_ULUM\assets\icons\app.ico") Then
  oLink.IconLocation = strFolder & "\SPJ_MIFTAHUL_ULUM\assets\icons\app.ico"
End If
oLink.Save

MsgBox "Shortcut Desktop 'SPJ BOS Miftahul Ulum (Terbaru)' berhasil dibuat!" & vbCrLf & vbCrLf & "Gunakan shortcut baru ini (bukan shortcut .EXE versi 1.0 lama) agar selalu membuka versi terbaru lengkap (Login Tahun Ajaran, ARKAS 2026, SK Yayasan/Lembaga, Kop Surat, dan Dapodik/EMIS).", 64, "Berhasil"
