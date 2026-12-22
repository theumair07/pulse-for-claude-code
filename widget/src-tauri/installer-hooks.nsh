; Uninstalling Pulse also takes its hooks, commands and skill out of Claude Code.
; Not during an update (then PULSE_UPDATING is set, below). "Delete the application data" also removes ~/.pulse (the project list).
!macro NSIS_HOOK_PREUNINSTALL
  ReadEnvStr $0 "PULSE_UPDATING"
  ${If} $UpdateMode <> 1
  ${AndIf} $0 == ""
    ${If} $DeleteAppDataCheckboxState = 1
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --disconnect --purge'
    ${Else}
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --disconnect'
    ${EndIf}
  ${EndIf}
!macroend

; Installing another version runs the old uninstaller first. Tell it this is an update, so Pulse stays
; connected to Claude Code. (The function sits in this macro because VERSION is not defined earlier.)
!define MUI_CUSTOMFUNCTION_GUIINIT PulseGuiInit
!macro NSIS_HOOK_PREFINISHPAGE
  Function PulseGuiInit
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCTNAME}" "DisplayVersion"
    ${If} $0 != ""
    ${AndIf} $0 != "${VERSION}"
      System::Call 'kernel32::SetEnvironmentVariable(t "PULSE_UPDATING", t "1")'
    ${EndIf}
  FunctionEnd
!macroend
