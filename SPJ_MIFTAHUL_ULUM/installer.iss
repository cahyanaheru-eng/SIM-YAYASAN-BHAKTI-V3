; Skrip Inno Setup Installer Windows untuk SPJ BOS Madrasah Diniyah Miftahul Ulum 2026
[Setup]
AppName=SPJ BOS Madrasah Diniyah Miftahul Ulum 2026
AppVersion=1.0.0
AppPublisher=Madrasah Diniyah Miftahul Ulum
DefaultDirName={localappdata}\SPJ_MIFTAHUL_ULUM
DefaultGroupName=SPJ BOS Miftahul Ulum
OutputDir=dist_installer
OutputBaseFilename=Setup_SPJ_Miftahul_Ulum_2026
Compression=lzma
SolidCompression=yes

[Languages]
Name: "indonesian"; MessagesFile: "compiler:Languages\Indonesian.isl"

[Files]
Source: "dist\SPJ_MIFTAHUL_ULUM.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "database\schema.sql"; DestDir: "{app}\database"; Flags: ignoreversion
Source: "PANDUAN_PENGGUNAAN.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\SPJ BOS Miftahul Ulum 2026"; Filename: "{app}\SPJ_MIFTAHUL_ULUM.exe"
Name: "{autodesktop}\SPJ BOS Miftahul Ulum 2026"; Filename: "{app}\SPJ_MIFTAHUL_ULUM.exe"

[Run]
Filename: "{app}\SPJ_MIFTAHUL_ULUM.exe"; Description: "Jalankan SPJ BOS Miftahul Ulum 2026"; Flags: nowait postinstall skipifsilent
