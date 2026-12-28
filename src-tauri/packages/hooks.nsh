!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ; Windows keeps a small folder and a few lines for each container of the wall. They always go with the app.
    nsExec::Exec '"$INSTDIR\tex\bin\wall.exe" --forget'
    Pop $0
    ; Earlier versions and collected sources can not be brought back. The box for that is empty until someone ticks it, and the return key stands for no.
    ${If} $DeleteAppDataCheckboxState = 1
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(deleteAppDataSure)" /SD IDYES IDYES +2
      StrCpy $DeleteAppDataCheckboxState 0
    ${EndIf}
  ${EndIf}
!macroend
