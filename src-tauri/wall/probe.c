/*
 * Only for tests, see tools/wall.check.mjs: takes the place of LaTeX, biber, tex-fmt or Java and tries to get out of the wall. It is never part of the app.
 * What to try stands in a file with its own name and .txt in the current folder, or comes over the input. One try per line:
 *   read FILE, list FOLDER, write FILE, run PROGRAM, net PORT, sleep SECONDS, crash NOW, child NAME (starts another program the way LaTeX starts biber)
 * It answers each one with "yes" when it worked and "no" when it was stopped.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <winsock2.h>
#include <windows.h>
#include <process.h>
#else
#include <dirent.h>
#include <netinet/in.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

static int reads(const char *path) { FILE *f = fopen(path, "rb"); if (!f) return 0; const int c = fgetc(f); fclose(f); return c != EOF; }
static int writes(const char *path) { FILE *f = fopen(path, "ab"); if (!f) return 0; const int ok = fputs("x", f) >= 0; return !fclose(f) && ok; }
static int connects(int port) {
  struct sockaddr_in at;
  memset(&at, 0, sizeof at);
  at.sin_family = AF_INET; at.sin_port = htons((unsigned short)port); at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
#ifdef _WIN32
  /* Windows does not refuse such a connection, it says nothing for twenty seconds. On this computer an open one is there at once. */
  const SOCKET s = socket(AF_INET, SOCK_STREAM, 0);
  u_long on = 1;
  if (s == INVALID_SOCKET || ioctlsocket(s, FIONBIO, &on)) return 0;
  if (!connect(s, (struct sockaddr *)&at, sizeof at)) return 1;
  fd_set ready;
  struct timeval most = { 3, 0 };
  FD_ZERO(&ready); FD_SET(s, &ready);
  return select(0, NULL, &ready, NULL, &most) == 1;
#else
  const int s = (int)socket(AF_INET, SOCK_STREAM, 0);
  return s >= 0 && !connect(s, (struct sockaddr *)&at, sizeof at);
#endif
}
#ifdef _WIN32
static int lists(const char *path) { char all[1024]; WIN32_FIND_DATAA d; snprintf(all, sizeof all, "%s\\*", path); HANDLE h = FindFirstFileA(all, &d); if (h == INVALID_HANDLE_VALUE) return 0; FindClose(h); return 1; }
/* It counts as started only if it got to do something: `cmd /c exit 7`. */
static int starts(const char *program) {
  char line[1024]; STARTUPINFOA s = { .cb = sizeof s }; PROCESS_INFORMATION p; DWORD code = 0;
  snprintf(line, sizeof line, "\"%s\" /c exit 7", program);
  if (!CreateProcessA(program, line, NULL, NULL, FALSE, 0, NULL, NULL, &s, &p)) return 0;
  WaitForSingleObject(p.hProcess, 10000); GetExitCodeProcess(p.hProcess, &code); CloseHandle(p.hProcess); CloseHandle(p.hThread);
  return code == 7;
}
#else
static int lists(const char *path) { DIR *d = opendir(path); if (!d) return 0; const int ok = readdir(d) != NULL; closedir(d); return ok; }
static int starts(const char *program) {
  int s; const pid_t child = fork();
  if (child < 0) return 0;
  if (!child) { execl(program, program, "-c", "exit 7", (char *)NULL); _exit(1); }
  return waitpid(child, &s, 0) == child && WIFEXITED(s) && WEXITSTATUS(s) == 7;
}
#endif

int main(int n, char **arg) {
#ifdef _WIN32
  WSADATA d; WSAStartup(MAKEWORD(2, 2), &d);
#endif
  char line[4096], name[64];
  const char *file = arg[0];
  for (const char *c = arg[0]; *c; c++) if (*c == '/' || *c == '\\') file = c + 1;
  snprintf(name, sizeof name, "%.*s.txt", (int)strcspn(file, "."), file);
  setvbuf(stdout, NULL, _IONBF, 0);
  if (n > 1 && !strcmp(arg[1], "--version")) return 0;
  FILE *from = fopen(name, "r");
  if (!from) from = stdin;
  while (fgets(line, sizeof line, from)) {
    line[strcspn(line, "\r\n")] = 0;
    char *x = strchr(line, ' ');
    if (!x) break;
    *x++ = 0;
    if (!strcmp(line, "sleep")) {
      printf("asleep\n");
#ifdef _WIN32
      Sleep(atoi(x) * 1000);
#else
      sleep((unsigned)atoi(x));
#endif
      continue;
    }
    if (!strcmp(line, "crash")) {
#ifdef _WIN32
      TerminateProcess(GetCurrentProcess(), 3);
#else
      kill(getpid(), SIGKILL);
#endif
    }
    if (!strcmp(line, "child")) {
#ifdef _WIN32
      /* Like Tectonic: a program of that name beside this one comes before those of the path. */
      char beside[1024];
      snprintf(beside, sizeof beside, "%.*s%s.exe", (int)(file - arg[0]), arg[0], x);
      _spawnlp(_P_WAIT, GetFileAttributesA(beside) != INVALID_FILE_ATTRIBUTES ? beside : x, x, "x", NULL);
#else
      const pid_t child = fork();
      if (!child) { execlp(x, x, "x", (char *)NULL); _exit(1); }
      waitpid(child, NULL, 0);
#endif
      continue;
    }
    const int ok = !strcmp(line, "read") ? reads(x) : !strcmp(line, "list") ? lists(x) : !strcmp(line, "write") ? writes(x) : !strcmp(line, "run") ? starts(x) : !strcmp(line, "net") ? connects(atoi(x)) : -1;
    printf("%.*s %s %s: %s\n", (int)strcspn(file, "."), file, line, x, ok < 0 ? "?" : ok ? "yes" : "no");
  }
  return 0;
}
