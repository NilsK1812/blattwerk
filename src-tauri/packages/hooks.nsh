; Windows keeps a small folder and a few lines for each container of the wall. They go with the app; projects and settings stay.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    nsExec::Exec '"$INSTDIR\tex\bin\wall.exe" --forget'
    Pop $0
  ${EndIf}
!macroend
