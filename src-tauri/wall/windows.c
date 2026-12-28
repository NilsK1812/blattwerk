/*
 * The wall around LaTeX, biber, tex-fmt and LanguageTool on Windows.
 *
 *   wall [--net] [--parent PID] [--read PATH]... [--write PATH]... [--run PATH]... [--biber PATH] -- PROGRAM ARGUMENT...
 *   wall --check          says whether this computer can hold the wall: 0 yes, 1 no
 *   wall --forget         takes away what Windows keeps about the containers, for the uninstaller
 *   wall --fetch FILE     reads a file once, so that OneDrive brings it to this computer
 *   biber ARGUMENT...     under this name, inside the wall: has the wall start the real biber in a container without internet
 *
 * An AppContainer closes all files, the internet and other programs' windows and memory. For every path that is named, the
 * container gets one capability whose number is made from that path, and only this number may use the path. So a project can never
 * read the copy of another one. A job ends everything as soon as this program ends, however that happens.
 * Whatever goes wrong here ends with 125 before the program has started. There is no way on without the wall.
 */
#undef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <aclapi.h>
#include <bcrypt.h>
#include <sddl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <userenv.h>
#include <wchar.h>

/* Older headers of MinGW-w64 do not know these yet. The values are those of Microsoft's own WinBase.h. */
#ifndef PROC_THREAD_ATTRIBUTE_JOB_LIST
#define PROC_THREAD_ATTRIBUTE_JOB_LIST 0x0002000D
#endif
#ifndef PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY
#define PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY 0x0002000E
#endif
#define MOST 24
#define LONG_PATH 32768

static DECLSPEC_NORETURN void stop(const wchar_t *what, DWORD error) {
  fwprintf(stderr, L"wall: %ls: error %lu\n", what, error);
  ExitProcess(125);
}
#define MUST(x, what) do { if (!(x)) stop(L##what, GetLastError()); } while (0)
static void *room(size_t n) { void *p = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, n); if (!p) stop(L"memory", ERROR_OUTOFMEMORY); return p; }

/* ---- Paths */
enum { READ_ONLY = 1, WRITE = 2, RUN = 4 };
struct place { const wchar_t *path; int access; PSID sid; wchar_t *real; };
static struct place places[MOST];
static int count;
/* The real biber. LaTeX must not even see it: Tectonic looks beside itself first and would start it with the internet. */
static const wchar_t *biber;

/* The one long name of a file, without links and short forms. */
static wchar_t *real(const wchar_t *path) {
  HANDLE h = CreateFileW(path, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
  if (h == INVALID_HANDLE_VALUE) return NULL;
  wchar_t *out = room(LONG_PATH * sizeof *out);
  const DWORD n = GetFinalPathNameByHandleW(h, out, LONG_PATH, 0);
  CloseHandle(h);
  return n && n < LONG_PATH ? out : NULL;
}
/* S-1-15-3-1024 and the SHA-256 of the path: the form Windows itself uses for capabilities with a name. */
static PSID number(const struct place *p) {
  wchar_t *text = room((wcslen(p->real) + 20) * sizeof *text), sid[200];
  DWORD hash[8];
  swprintf(text, wcslen(p->real) + 20, L"blattwerk %d %ls", p->access, p->real);
  CharLowerW(text);
  /* The short way, BCryptHash and BCRYPT_SHA256_ALG_HANDLE, is missing in older headers of MinGW-w64. */
  BCRYPT_ALG_HANDLE kind = NULL;
  BCRYPT_HASH_HANDLE sum = NULL;
  LONG no = BCryptOpenAlgorithmProvider(&kind, BCRYPT_SHA256_ALGORITHM, NULL, 0);
  if (!no) no = BCryptCreateHash(kind, &sum, NULL, 0, NULL, 0, 0);
  if (!no) no = BCryptHashData(sum, (PUCHAR)text, (ULONG)(wcslen(text) * sizeof *text), 0);
  if (!no) no = BCryptFinishHash(sum, (PUCHAR)hash, sizeof hash, 0);
  if (no) stop(L"hash", (DWORD)no);
  BCryptDestroyHash(sum); BCryptCloseAlgorithmProvider(kind, 0);
  swprintf(sid, 200, L"S-1-15-3-1024-%lu-%lu-%lu-%lu-%lu-%lu-%lu-%lu", hash[0], hash[1], hash[2], hash[3], hash[4], hash[5], hash[6], hash[7]);
  PSID out;
  MUST(ConvertStringSidToSidW(sid, &out), "capability");
  return out;
}
/* Adds one line to the permissions of a path. All other lines stay as they are. */
static void grant(struct place *p) {
  PACL old = NULL, new = NULL;
  PSECURITY_DESCRIPTOR all = NULL;
  const DWORD rights = p->access == WRITE ? FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE | FILE_DELETE_CHILD : FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
  DWORD no = GetNamedSecurityInfoW((LPWSTR)p->path, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &old, NULL, &all);
  if (no) stop(p->path, no);
  for (DWORD i = 0; old && i < old->AceCount; i++) {
    ACCESS_ALLOWED_ACE *a;
    if (GetAce(old, i, (void **)&a) && a->Header.AceType == ACCESS_ALLOWED_ACE_TYPE && !(a->Header.AceFlags & INHERITED_ACE) && EqualSid(&a->SidStart, p->sid) && (a->Mask & rights) == rights) { LocalFree(all); return; }
  }
  EXPLICIT_ACCESSW e;
  ZeroMemory(&e, sizeof e);
  e.grfAccessPermissions = rights; e.grfAccessMode = GRANT_ACCESS;
  e.grfInheritance = GetFileAttributesW(p->path) & FILE_ATTRIBUTE_DIRECTORY ? SUB_CONTAINERS_AND_OBJECTS_INHERIT : NO_INHERITANCE;
  e.Trustee.TrusteeForm = TRUSTEE_IS_SID; e.Trustee.TrusteeType = TRUSTEE_IS_UNKNOWN; e.Trustee.ptstrName = (LPWSTR)p->sid;
  if ((no = SetEntriesInAclW(1, &e, old, &new)) || (no = SetNamedSecurityInfoW((LPWSTR)p->path, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, new, NULL))) stop(p->path, no);
  LocalFree(new); LocalFree(all);
}
static void name(const wchar_t *path, int access) {
  if (count == MOST) stop(L"too many paths", 0);
  wchar_t *long_name = real(path);
  /* What is not there can not be used either. */
  if (!long_name) return;
  struct place *p = &places[count++];
  p->path = path; p->access = access; p->real = long_name; p->sid = number(p);
  grant(p);
}

/* ---- The container */
static const wchar_t *const NAMES[] = { L"tectonic", L"tex-fmt", L"java", L"wall", L"probe" };
static PSID container(const wchar_t *program) {
  const wchar_t *file = wcsrchr(program, L'\\');
  wchar_t id[80];
  PSID sid = NULL;
  swprintf(id, 60, L"Blattwerk.%.40ls", file ? file + 1 : program);
  wchar_t *dot = wcsrchr(id, L'.');
  if (dot && !_wcsicmp(dot, L".exe")) *dot = 0;
  HRESULT no = CreateAppContainerProfile(id, L"Blattwerk", L"Blattwerk", NULL, 0, &sid);
  if (no == HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)) no = DeriveAppContainerSidFromAppContainerName(id, &sid);
  if (FAILED(no)) stop(L"container", (DWORD)no);
  return sid;
}
/* Windows gives each container a folder for unfinished files. What a run left there is not for the next one. */
static void empty(const wchar_t *dir, int depth) {
  wchar_t *all = room(LONG_PATH * sizeof *all);
  WIN32_FIND_DATAW d;
  swprintf(all, LONG_PATH, L"%ls\\*", dir);
  HANDLE h = FindFirstFileW(all, &d);
  if (h != INVALID_HANDLE_VALUE) {
    do {
      if (!wcscmp(d.cFileName, L".") || !wcscmp(d.cFileName, L"..")) continue;
      swprintf(all, LONG_PATH, L"%ls\\%ls", dir, d.cFileName);
      if (d.dwFileAttributes & FILE_ATTRIBUTE_READONLY) SetFileAttributesW(all, FILE_ATTRIBUTE_NORMAL);
      /* A link is removed itself; nothing behind it is touched. */
      if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) DeleteFileW(all);
      else { if (!(d.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) && depth < 20) empty(all, depth + 1); RemoveDirectoryW(all); }
    } while (FindNextFileW(h, &d));
    FindClose(h);
  }
  HeapFree(GetProcessHeap(), 0, all);
}
static void tidy(PSID sid) {
  LPWSTR text = NULL, dir = NULL;
  wchar_t temp[MAX_PATH + 20];
  if (ConvertSidToStringSidW(sid, &text) && SUCCEEDED(GetAppContainerFolderPath(text, &dir))) { swprintf(temp, MAX_PATH + 20, L"%ls\\Temp", dir); empty(temp, 0); CoTaskMemFree(dir); }
  LocalFree(text);
}

/* Windows does not start a program in a container (error 203) when these are missing in the environment, and the app hands over almost nothing. */
static void environment(PSID sid) {
  LPWSTR text = NULL, dir = NULL;
  wchar_t temp[MAX_PATH + 20];
  MUST(ConvertSidToStringSidW(sid, &text), "folder of the container");
  const HRESULT no = GetAppContainerFolderPath(text, &dir);
  if (FAILED(no)) stop(L"folder of the container", (DWORD)no);
  swprintf(temp, MAX_PATH + 20, L"%ls\\Temp", dir);
  /* Windows itself adds the part from here on for a program in a container. */
  wchar_t *own = wcsstr(dir, L"\\Packages\\");
  if (own) *own = 0;
  const struct { const wchar_t *name, *value; } all[] = { { L"LOCALAPPDATA", dir }, { L"TEMP", temp }, { L"TMP", temp } };
  for (int i = 0; i < 3; i++) if (!GetEnvironmentVariableW(all[i].name, NULL, 0)) MUST(SetEnvironmentVariableW(all[i].name, all[i].value), "environment");
  CoTaskMemFree(dir); LocalFree(text);
}

/* ---- Programs */
/* One argument the way programs on Windows take their line apart again. */
static wchar_t *quote(wchar_t *to, const wchar_t *arg) {
  *to++ = L'"';
  for (;; arg++) {
    size_t back = 0;
    while (*arg == L'\\') { arg++; back++; }
    if (!*arg) { for (back *= 2; back; back--) *to++ = L'\\'; break; }
    if (*arg == L'"') back = back * 2 + 1;
    for (; back; back--) *to++ = L'\\';
    *to++ = *arg;
  }
  *to++ = L'"';
  *to = 0;
  return to;
}
static wchar_t *line(int n, wchar_t **arg) {
  size_t size = 1;
  for (int i = 0; i < n; i++) size += wcslen(arg[i]) * 2 + 3;
  wchar_t *all = room(size * sizeof *all), *at = all;
  for (int i = 0; i < n; i++) { if (i) *at++ = L' '; at = quote(at, arg[i]); }
  return all;
}

struct run { const wchar_t *program; wchar_t *line; const wchar_t *dir; PSID sid; int net, processes; HANDLE in, out, err, pass[2]; };
static int hidden(const struct run *r, const struct place *p) { return biber && r->program != biber && !_wcsicmp(p->path, biber); }
/* May this program run at all? Asked by Windows before its first step. */
static int allowed(const struct run *r, HANDLE file) {
  wchar_t *path = room(LONG_PATH * sizeof *path);
  const DWORD n = GetFinalPathNameByHandleW(file, path, LONG_PATH, 0), error = n ? 0 : GetLastError();
  int ok = 0;
  for (int i = 0; n && n < LONG_PATH && i < count && !ok; i++) if (places[i].access == RUN && !hidden(r, &places[i])) {
    const size_t len = wcslen(places[i].real);
    ok = !_wcsnicmp(path, places[i].real, len) && (!path[len] || path[len] == L'\\');
  }
  if (!ok) fwprintf(stderr, L"wall: not allowed to start: %ls: error %lu\n", path, error);
  HeapFree(GetProcessHeap(), 0, path);
  return ok;
}
static DWORD start(struct run *r) {
  BYTE net[SECURITY_MAX_SID_SIZE];
  DWORD size = sizeof net;
  SID_AND_ATTRIBUTES can[MOST + 1];
  SECURITY_CAPABILITIES inside = { r->sid, can, 0, 0 };
  for (int i = 0; i < count; i++) if (!hidden(r, &places[i])) can[inside.CapabilityCount++] = (SID_AND_ATTRIBUTES){ places[i].sid, SE_GROUP_ENABLED };
  if (r->net) { MUST(CreateWellKnownSid(WinCapabilityInternetClientSid, NULL, net, &size), "internet"); can[inside.CapabilityCount++] = (SID_AND_ATTRIBUTES){ net, SE_GROUP_ENABLED }; }

  HANDLE job = CreateJobObjectW(NULL, NULL);
  MUST(job, "job");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit;
  ZeroMemory(&limit, sizeof limit);
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION | (r->processes > 1 ? JOB_OBJECT_LIMIT_JOB_TIME : 0);
  limit.BasicLimitInformation.ActiveProcessLimit = (DWORD)r->processes;
  limit.BasicLimitInformation.PerJobUserTimeLimit.QuadPart = 1200LL * 10000000;
  MUST(SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit), "job");
  JOBOBJECT_BASIC_UI_RESTRICTIONS ui = { JOB_OBJECT_UILIMIT_DESKTOP | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS | JOB_OBJECT_UILIMIT_EXITWINDOWS | JOB_OBJECT_UILIMIT_GLOBALATOMS | JOB_OBJECT_UILIMIT_HANDLES | JOB_OBJECT_UILIMIT_READCLIPBOARD | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS | JOB_OBJECT_UILIMIT_WRITECLIPBOARD };
  MUST(SetInformationJobObject(job, JobObjectBasicUIRestrictions, &ui, sizeof ui), "job");

  /* Only these come along, each one once. */
  HANDLE want[] = { r->in, r->out, r->err, r->pass[0], r->pass[1] }, take[5];
  size_t n = 0;
  for (int i = 0; i < 5; i++) {
    size_t k = 0;
    if (!want[i] || want[i] == INVALID_HANDLE_VALUE) continue;
    while (k < n && take[k] != want[i]) k++;
    if (k == n) { MUST(SetHandleInformation(want[i], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT), "handle"); take[n++] = want[i]; }
  }

  STARTUPINFOEXW s;
  SIZE_T bytes = 0;
  DWORD alone = 1; /* PROCESS_CREATION_CHILD_PROCESS_RESTRICTED */
  const int single = r->processes == 1;
  ZeroMemory(&s, sizeof s);
  s.StartupInfo.cb = sizeof s; s.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  s.StartupInfo.hStdInput = r->in; s.StartupInfo.hStdOutput = r->out; s.StartupInfo.hStdError = r->err;
  InitializeProcThreadAttributeList(NULL, 4, 0, &bytes);
  s.lpAttributeList = room(bytes);
  MUST(InitializeProcThreadAttributeList(s.lpAttributeList, 4, 0, &bytes), "start");
  MUST(UpdateProcThreadAttribute(s.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &inside, sizeof inside, NULL, NULL), "start");
  MUST(UpdateProcThreadAttribute(s.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job, sizeof job, NULL, NULL), "start");
  if (n) MUST(UpdateProcThreadAttribute(s.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, take, n * sizeof *take, NULL, NULL), "start");
  if (single) MUST(UpdateProcThreadAttribute(s.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, &alone, sizeof alone, NULL, NULL), "start");

  environment(r->sid);
  PROCESS_INFORMATION p;
  if (!CreateProcessW(r->program, r->line, NULL, NULL, n > 0, EXTENDED_STARTUPINFO_PRESENT | (single ? 0 : DEBUG_PROCESS), NULL, r->dir, &s.StartupInfo, &p)) stop(r->program, GetLastError());
  DWORD code = 125;
  if (single) WaitForSingleObject(p.hProcess, INFINITE);
  /* As the debugger of LaTeX and biber this program hears of every new process before that one can do anything. */
  else for (DEBUG_EVENT e; WaitForDebugEventEx(&e, INFINITE);) {
    DWORD on = DBG_CONTINUE;
    int over = 0;
    if (e.dwDebugEventCode == CREATE_PROCESS_DEBUG_EVENT) {
      if (!allowed(r, e.u.CreateProcessInfo.hFile) && !TerminateProcess(e.u.CreateProcessInfo.hProcess, 126)) stop(L"end", GetLastError());
      if (e.u.CreateProcessInfo.hFile) CloseHandle(e.u.CreateProcessInfo.hFile);
    } else if (e.dwDebugEventCode == LOAD_DLL_DEBUG_EVENT) { if (e.u.LoadDll.hFile) CloseHandle(e.u.LoadDll.hFile); }
    else if (e.dwDebugEventCode == EXCEPTION_DEBUG_EVENT) { if (e.u.Exception.ExceptionRecord.ExceptionCode != EXCEPTION_BREAKPOINT) on = DBG_EXCEPTION_NOT_HANDLED; }
    else if (e.dwDebugEventCode == EXIT_PROCESS_DEBUG_EVENT) over = e.dwProcessId == p.dwProcessId;
    ContinueDebugEvent(e.dwProcessId, e.dwThreadId, on);
    if (over) break;
  }
  WaitForSingleObject(p.hProcess, 10000);
  GetExitCodeProcess(p.hProcess, &code);
  CloseHandle(p.hThread); CloseHandle(p.hProcess);
  /* Whatever is still running of it ends here. */
  TerminateJobObject(job, 126);
  CloseHandle(job);
  DeleteProcThreadAttributeList(s.lpAttributeList);
  return code;
}

/* ---- biber: LaTeX may use the internet to get packages, biber may not. So LaTeX only gets a stand-in, which asks here. */
struct wish { DWORD pid, dir, line; HANDLE out, err; };
struct office { HANDLE ask, answer; PSID sid; };
static int whole(HANDLE h, void *to, DWORD n, int writing) {
  for (DWORD done; n; n -= done, to = (char *)to + done) if (!(writing ? WriteFile(h, to, n, &done, NULL) : ReadFile(h, to, n, &done, NULL)) || !done) return 0;
  return 1;
}
static DWORD WINAPI serve(LPVOID arg) {
  struct office *o = arg;
  struct wish w;
  while (whole(o->ask, &w, sizeof w, 0)) {
    if (w.dir > LONG_PATH || w.line > LONG_PATH) stop(L"biber", ERROR_INVALID_DATA);
    wchar_t *dir = room((w.dir + 1) * sizeof *dir), *args = room((w.line + 1) * sizeof *args);
    if (!whole(o->ask, dir, w.dir * sizeof *dir, 0) || !whole(o->ask, args, w.line * sizeof *args, 0)) break;
    /* biber finds its own file by the first word of the line, so that has to be its whole path. */
    wchar_t *all = room((wcslen(biber) * 2 + w.line + 5) * sizeof *all), *at = quote(all, biber);
    *at++ = L' '; wcscpy(at, args);
    struct run r = { .program = biber, .line = all, .dir = dir, .sid = o->sid, .processes = 2 };
    /* Its output goes where LaTeX wants to read it. Only a process of this container can be meant, so nothing foreign can be handed over. */
    HANDLE from = OpenProcess(PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, w.pid), token = NULL;
    BYTE info[SECURITY_MAX_SID_SIZE + sizeof(TOKEN_APPCONTAINER_INFORMATION)];
    DWORD size;
    if (from && OpenProcessToken(from, TOKEN_QUERY, &token) && GetTokenInformation(token, TokenAppContainerSid, info, sizeof info, &size)) {
      const PSID its = ((TOKEN_APPCONTAINER_INFORMATION *)info)->TokenAppContainer;
      if (its && EqualSid(its, o->sid)) {
        DuplicateHandle(from, w.out, GetCurrentProcess(), &r.out, 0, TRUE, DUPLICATE_SAME_ACCESS);
        DuplicateHandle(from, w.err, GetCurrentProcess(), &r.err, 0, TRUE, DUPLICATE_SAME_ACCESS);
      }
    }
    DWORD code = start(&r);
    if (token) CloseHandle(token);
    if (from) CloseHandle(from);
    if (r.out) CloseHandle(r.out);
    if (r.err) CloseHandle(r.err);
    HeapFree(GetProcessHeap(), 0, dir); HeapFree(GetProcessHeap(), 0, args); HeapFree(GetProcessHeap(), 0, all);
    if (!whole(o->answer, &code, sizeof code, 1)) break;
  }
  return 0;
}
static int stand_in(int n, wchar_t **arg) {
  wchar_t text[64], *dir = room(LONG_PATH * sizeof *dir);
  unsigned long long ask, answer;
  if (!GetEnvironmentVariableW(L"BLATTWERK_WALL", text, 64) || swscanf(text, L"%llu,%llu", &ask, &answer) != 2) stop(L"biber", ERROR_ENVVAR_NOT_FOUND);
  wchar_t *args = line(n - 1, arg + 1);
  struct wish w = { GetCurrentProcessId(), GetCurrentDirectoryW(LONG_PATH, dir), (DWORD)wcslen(args), GetStdHandle(STD_OUTPUT_HANDLE), GetStdHandle(STD_ERROR_HANDLE) };
  DWORD code = 125;
  const HANDLE to = (HANDLE)(uintptr_t)ask;
  MUST(whole(to, &w, sizeof w, 1) && whole(to, dir, w.dir * sizeof *dir, 1) && whole(to, args, w.line * sizeof *args, 1) && whole((HANDLE)(uintptr_t)answer, &code, sizeof code, 0), "biber");
  return (int)code;
}

/* ---- The app */
static DWORD WINAPI follow(LPVOID parent) { WaitForSingleObject(parent, INFINITE); ExitProcess(125); }

/* Not whether the parts are there, but whether they hold: this program tries it from inside. */
static int check(const wchar_t *me) {
  wchar_t temp[MAX_PATH], foreign[MAX_PATH], *args[] = { (wchar_t *)me, L"--try", foreign };
  MUST(GetTempPathW(MAX_PATH, temp) && GetTempFileNameW(temp, L"bw", 0, foreign), "check");
  HANDLE h = CreateFileW(foreign, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, 0, NULL);
  DWORD n;
  MUST(h != INVALID_HANDLE_VALUE && WriteFile(h, "x", 1, &n, NULL), "check");
  CloseHandle(h);
  name(me, RUN);
  struct run r = { .program = me, .line = line(3, args), .sid = container(me), .processes = 2, .out = GetStdHandle(STD_OUTPUT_HANDLE), .err = GetStdHandle(STD_ERROR_HANDLE) };
  const DWORD code = start(&r);
  DeleteFileW(foreign);
  if (!code) return 0;
  fwprintf(stderr, L"wall: the check ended with %lu\n", code);
  return 1;
}
static int try_all(const wchar_t *foreign) {
  wchar_t cmd[MAX_PATH], args[] = L"cmd /c exit 7";
  STARTUPINFOW s = { .cb = sizeof s };
  PROCESS_INFORMATION p;
  DWORD code = 0;
  BOOL inside = FALSE;
  HANDLE token;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token) || !GetTokenInformation(token, TokenIsAppContainer, &inside, sizeof inside, &code) || !inside) return 2;
  if (CreateFileW(foreign, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL) != INVALID_HANDLE_VALUE) return 3;
  if (CreateFileW(foreign, GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL) != INVALID_HANDLE_VALUE) return 4;
  GetSystemDirectoryW(cmd, MAX_PATH - 10);
  wcscat(cmd, L"\\cmd.exe");
  code = 0;
  if (CreateProcessW(cmd, args, NULL, NULL, FALSE, 0, NULL, NULL, &s, &p)) { WaitForSingleObject(p.hProcess, 10000); GetExitCodeProcess(p.hProcess, &code); }
  return code == 7 ? 5 : 0;
}

int wmain(int n, wchar_t **arg) {
  wchar_t *me = room(LONG_PATH * sizeof *me);
  int net = 0, i = 1;
  MUST(GetModuleFileNameW(NULL, me, LONG_PATH), "name");
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
  const wchar_t *file = wcsrchr(me, L'\\');
  if (file && !_wcsicmp(file + 1, L"biber.exe")) return stand_in(n, arg);
  if (n == 2 && !wcscmp(arg[1], L"--check")) return check(me);
  if (n == 3 && !wcscmp(arg[1], L"--try")) return try_all(arg[2]);
  if (n == 2 && !wcscmp(arg[1], L"--forget")) {
    wchar_t id[80];
    for (size_t k = 0; k < sizeof NAMES / sizeof *NAMES; k++) { swprintf(id, 80, L"Blattwerk.%ls", NAMES[k]); DeleteAppContainerProfile(id); }
    return 0;
  }
  if (n == 3 && !wcscmp(arg[1], L"--fetch")) {
    static char part[1 << 16];
    DWORD got = 1;
    HANDLE h = CreateFileW(arg[2], GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
    MUST(h != INVALID_HANDLE_VALUE, "fetch");
    while (got) MUST(ReadFile(h, part, sizeof part, &got, NULL), "fetch");
    return 0;
  }

  HANDLE parent = NULL;
  for (; i < n && wcscmp(arg[i], L"--"); i++) {
    if (!wcscmp(arg[i], L"--net")) { net = 1; continue; }
    if (i + 1 >= n) stop(arg[i], ERROR_INVALID_PARAMETER);
    if (!wcscmp(arg[i], L"--parent")) { parent = OpenProcess(SYNCHRONIZE, FALSE, (DWORD)_wtoi(arg[++i])); MUST(parent, "parent"); }
    else if (!wcscmp(arg[i], L"--biber")) biber = arg[++i];
    else if (!wcscmp(arg[i], L"--read")) name(arg[++i], READ_ONLY);
    else if (!wcscmp(arg[i], L"--write")) name(arg[++i], WRITE);
    else if (!wcscmp(arg[i], L"--run")) name(arg[++i], RUN);
    else stop(arg[i], ERROR_INVALID_PARAMETER);
  }
  if (i + 1 >= n) stop(L"no program", ERROR_INVALID_PARAMETER);
  if (parent && !CreateThread(NULL, 0, follow, parent, 0, NULL)) stop(L"parent", GetLastError());

  struct run r = { .program = arg[i + 1], .line = line(n - i - 1, arg + i + 1), .sid = container(arg[i + 1]), .net = net, .processes = biber ? 2 : 1, .in = GetStdHandle(STD_INPUT_HANDLE), .out = GetStdHandle(STD_OUTPUT_HANDLE), .err = GetStdHandle(STD_ERROR_HANDLE) };
  if (biber) {
    static struct office o;
    wchar_t text[64];
    SECURITY_ATTRIBUTES pass = { sizeof pass, NULL, TRUE };
    MUST(CreatePipe(&o.ask, &r.pass[0], &pass, 0) && CreatePipe(&r.pass[1], &o.answer, &pass, 0), "biber");
    MUST(SetHandleInformation(o.ask, HANDLE_FLAG_INHERIT, 0) && SetHandleInformation(o.answer, HANDLE_FLAG_INHERIT, 0), "biber");
    o.sid = r.sid;
    swprintf(text, 64, L"%llu,%llu", (unsigned long long)(uintptr_t)r.pass[0], (unsigned long long)(uintptr_t)r.pass[1]);
    MUST(SetEnvironmentVariableW(L"BLATTWERK_WALL", text) && CreateThread(NULL, 0, serve, &o, 0, NULL), "biber");
    /* Without it, Windows makes memory much slower for programs that are watched. */
    SetEnvironmentVariableW(L"_NO_DEBUG_HEAP", L"1");
    tidy(r.sid);
  }
  const DWORD code = start(&r);
  if (biber) tidy(r.sid);
  ExitProcess(code);
}
