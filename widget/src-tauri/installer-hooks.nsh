; Uninstalling Pulse also takes its hooks, commands and skill out of Claude Code.
; Not during an update. "Delete the application data" also removes ~/.pulse (the project list).
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ${If} $DeleteAppDataCheckboxState = 1
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --disconnect --purge'
    ${Else}
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --disconnect'
    ${EndIf}
  ${EndIf}
!macroend
