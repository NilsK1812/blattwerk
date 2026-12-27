/*
 * Starts biber inside the wall on Windows.
 *
 *   biber ARGUMENT...     with PAR_GLOBAL_TEMP naming the folder biber has unpacked itself into
 *
 * The biber.exe of its makers has a fixed place in memory and no way to be moved. Windows moves every program in a container and
 * so refuses that one (error 623). It is only a shell around Perl, though. This program does the same: it loads the Perl that
 * biber brought along and has it run biber's own files.
 */
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>

#define MOST 64
static int stop(const char *what) { fprintf(stderr, "biber: %s: error %lu\n", what, GetLastError()); return 125; }

int main(int n, char **arg) {
  static char home[MAX_PATH], path[4 * MAX_PATH], more[MAX_PATH + 64], lib[MAX_PATH + 32], script[MAX_PATH + 32], *all[MOST + 4];
  const DWORD size = GetEnvironmentVariableA("PAR_GLOBAL_TEMP", home, MAX_PATH);
  if (!size || size >= MAX_PATH || n > MOST) return stop("folder");
  snprintf(more, sizeof more, "%s\\inc\\shlib\\MSWin32-x64-multi-thread", home);
  snprintf(path, sizeof path, "PATH=%s;%s", more, home);
  snprintf(lib, sizeof lib, "-I%s\\inc\\lib", home);
  snprintf(script, sizeof script, "%s\\inc\\script\\biber-MSWIN64", home);
  /* The libraries of the Perl modules lie in a folder of their own, and nothing is ever loaded from the current folder. */
  if (_putenv(path) || !SetEnvironmentVariableA("PATH", path + 5) || !SetDllDirectoryA(more)) return stop("libraries");
  snprintf(path, sizeof path, "%s\\perl532.dll", home);
  const HMODULE perl = LoadLibraryExA(path, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
  if (!perl) return stop("Perl");
  int (*run)(int, char **, char **) = (int (*)(int, char **, char **))(void *)GetProcAddress(perl, "RunPerl");
  if (!run) return stop("RunPerl");
  all[0] = arg[0]; all[1] = lib; all[2] = script;
  for (int i = 1; i < n; i++) all[i + 2] = arg[i];
  return run(n + 2, all, _environ);
}
