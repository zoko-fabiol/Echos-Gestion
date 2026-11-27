; Echo Gestion C++20 Native Desktop Installer (NSIS MUI2)
; Remplace en place la version Electron dans $LOCALAPPDATA\Programs\Echo Gestion
; tout en preservant integralement %APPDATA%\echos-gestion\ (donnees, session, cache offline)
Unicode True

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "Echo Gestion"
!define APP_VERSION "2.0.3"
!define APP_PUBLISHER "Echos De Chez Moi"
!define REG_KEY "Software\EchoGestionNative"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\EchoGestionNative"
!define ELECTRON_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\1e14f2c8-bff1-5b8c-a1a5-539abb3d7e0b"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\..\release\Echo Gestion Setup ${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Echo Gestion"
InstallDirRegKey HKCU "${REG_KEY}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ICON "..\shell\app.ico"
!define MUI_UNICON "..\shell\app.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Echo Gestion.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Lancer Echo Gestion maintenant"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "French"

Section "Echo Gestion Desktop C++20" SecMain
  SectionIn RO

  ; 1. Fermer proprement toute instance active d'Echo Gestion (Electron ou C++)
  nsExec::Exec 'taskkill /F /IM "Echo Gestion.exe"'
  Pop $0
  Sleep 400

  ; 2. Remplacer proprement l'ancienne installation Electron de facon 100% synchrone
  ;    (sans lancer Uninstall Echo Gestion.exe en asynchrone qui supprimerait www/ apres coup,
  ;     et sans jamais toucher a %APPDATA%\echos-gestion)
  DeleteRegKey HKCU "${ELECTRON_UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\echos-gestion"
  RMDir /r "$LOCALAPPDATA\echos-gestion-updater"

  ; Nettoyer tous les anciens binaires Electron dans le dossier cible
  Delete "$INSTDIR\Echo Gestion.exe"
  RMDir /r "$INSTDIR\locales"
  RMDir /r "$INSTDIR\resources"
  Delete "$INSTDIR\chrome_100_percent.pak"
  Delete "$INSTDIR\chrome_200_percent.pak"
  Delete "$INSTDIR\d3dcompiler_47.dll"
  Delete "$INSTDIR\dxcompiler.dll"
  Delete "$INSTDIR\dxil.dll"
  Delete "$INSTDIR\ffmpeg.dll"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\libEGL.dll"
  Delete "$INSTDIR\libGLESv2.dll"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\resources.pak"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\Uninstall Echo Gestion.exe"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
  RMDir /r "$INSTDIR\www"

  ; 3. Installer l'executable C++20 natif et le bundle web offline www/
  SetOutPath "$INSTDIR"
  File "..\bin\Echo Gestion.exe"

  SetOutPath "$INSTDIR\www"
  File /r "..\bin\www\*.*"

  SetOutPath "$INSTDIR"
  WriteRegStr HKCU "${REG_KEY}" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; 4. Raccourcis Menu Demarrer & Bureau (identiques a l'installation precedente)
  CreateDirectory "$SMPROGRAMS\Echo Gestion"
  CreateShortCut "$SMPROGRAMS\Echo Gestion\Echo Gestion.lnk" "$INSTDIR\Echo Gestion.exe" "" "$INSTDIR\Echo Gestion.exe" 0
  CreateShortCut "$SMPROGRAMS\Echo Gestion\Desinstaller Echo Gestion.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\Echo Gestion.lnk" "$INSTDIR\Echo Gestion.exe" "" "$INSTDIR\Echo Gestion.exe" 0

  ; 5. Verifier que Microsoft Edge WebView2 Runtime est present (preinstalle sur Windows 10/11)
  ReadRegStr $2 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $2 == ""
    ReadRegStr $2 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $2 == ""
    MessageBox MB_ICONINFORMATION|MB_OK "Microsoft Edge WebView2 Runtime n'a pas ete detecte sur ce PC. Telechargez-le sur developer.microsoft.com/microsoft-edge/webview2/ si Echo Gestion ne demarre pas."
  ${EndIf}

  ; 6. Entree Programmes et fonctionnalites Windows
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Echo Gestion ${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Echo Gestion.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" $0
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "Echo Gestion.exe"'
  Pop $0
  Sleep 300

  Delete "$INSTDIR\Echo Gestion.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\www"
  RMDir "$INSTDIR"

  Delete "$DESKTOP\Echo Gestion.lnk"
  Delete "$SMPROGRAMS\Echo Gestion\Echo Gestion.lnk"
  Delete "$SMPROGRAMS\Echo Gestion\Desinstaller Echo Gestion.lnk"
  RMDir "$SMPROGRAMS\Echo Gestion"

  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${REG_KEY}"
SectionEnd
