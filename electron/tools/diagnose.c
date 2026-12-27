#include <windows.h>
#include <initguid.h>
#include <knownfolders.h>
#include <shlobj.h>
#include <stdio.h>
static void folder(const wchar_t *n, const GUID *id) {
  const DWORD flags[] = { 0, 0x4000, 0x10000, 0x14000 };
  for (int i = 0; i < 4; i++) {
    PWSTR p = NULL; const HRESULT hr = SHGetKnownFolderPath(id, flags[i], NULL, &p);
    const DWORD a = p ? GetFileAttributesW(p) : 0, e = p && a == INVALID_FILE_ATTRIBUTES ? GetLastError() : 0;
    wprintf(L"  %ls flags %05lx: %08lx %ls attributes %lx error %lu\n", n, flags[i], (unsigned long)hr, p ? p : L"-", a, e);
    CoTaskMemFree(p);
  }
}
static void value(const wchar_t *key, const wchar_t *name) {
  wchar_t v[1024]; DWORD n = sizeof v; const LSTATUS s = RegGetValueW(HKEY_CURRENT_USER, key, name, RRF_RT_ANY | RRF_NOEXPAND, NULL, v, &n);
  wprintf(L"  HKCU %ls: %ld %ls\n", name, s, s ? L"-" : v);
}
int main(void) {
  folder(L"Roaming", &FOLDERID_RoamingAppData); folder(L"Local", &FOLDERID_LocalAppData); folder(L"Profile", &FOLDERID_Profile);
  const wchar_t *const k = L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";
  value(k, L"AppData"); value(k, L"Local AppData");
  const wchar_t *const e[] = { L"USERPROFILE", L"APPDATA", L"LOCALAPPDATA", L"TEMP" };
  for (int i = 0; i < 4; i++) { wchar_t v[1024] = L"-"; GetEnvironmentVariableW(e[i], v, 1024); wprintf(L"  %ls=%ls\n", e[i], v); }
  return 0;
}
