; Windows keeps a small folder and a few lines for each container of the wall. They go with the app; projects and settings stay.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec '"$INSTDIR\resources\tex\bin\wall.exe" --forget'
    Pop $0
  ${endIf}
!macroend
