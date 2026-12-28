//! What macOS, Linux and Windows do differently with files and programs. Everything else in src-tauri works the same way on all three.
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub const MAC: bool = cfg!(target_os = "macos");
pub const WIN: bool = cfg!(windows);
pub const EXE: &str = std::env::consts::EXE_SUFFIX;
/// Where each system wants settings and things that can be made again, below the home folder. They bear the identifier of the app: on Windows the program itself lies in AppData/Local/Blattwerk.
pub const PLACES: [&str; 2] = if MAC { ["Library/Application Support/local.blattwerk.editor", "Library/Caches/local.blattwerk.editor"] } else if WIN { ["AppData/Roaming/local.blattwerk.editor", "AppData/Local/local.blattwerk.editor"] } else { [".config/local.blattwerk.editor", ".cache/local.blattwerk.editor"] };
/// A switch of the checks. Only a build for them listens; the app for people does not even hold the names, see normal.check.mjs.
pub fn switch(name: &str) -> Option<std::ffi::OsString> { if cfg!(feature = "testing") { std::env::var_os(name) } else { None } }
/// The home folder of the person.
pub fn home() -> Option<PathBuf> { std::env::var_os(if WIN { "USERPROFILE" } else { "HOME" }).map(PathBuf::from) }

/// A place below a folder, with the lines of this system between its parts.
pub fn below(dir: &Path, name: &str) -> PathBuf { dir.join(name).components().collect() }

/// The one real path of something, in the usual form of the system.
pub fn real(p: &Path) -> io::Result<PathBuf> {
    let r = fs::canonicalize(p)?;
    Ok(if WIN { plain(&r.to_string_lossy()).into() } else { r })
}
/// Windows hands out real paths in a form that many programs do not understand.
fn plain(p: &str) -> String { match p.strip_prefix(r"\\?\UNC\") { Some(x) => format!(r"\\{x}"), None => p.strip_prefix(r"\\?\").filter(|x| x.as_bytes().get(1) == Some(&b':')).unwrap_or(p).into() } }

/// Another program has the file open. Only Windows refuses then, and mostly only for a moment.
pub fn busy(e: &io::Error) -> bool { WIN && (matches!(e.kind(), ErrorKind::PermissionDenied | ErrorKind::ResourceBusy) || matches!(e.raw_os_error(), Some(32 | 33))) }
/// Moves something to its place in one step.
pub fn place(from: &Path, to: &Path) -> io::Result<()> {
    for _ in 0..20 { match fs::rename(from, to) { Err(e) if busy(&e) => std::thread::sleep(Duration::from_millis(100)), x => return x } }
    fs::rename(from, to)
}
/// Takes a folder away with everything in it. Windows may need a moment until a program that has just ended lets go of it.
pub fn clear(dir: &Path) -> io::Result<()> {
    for n in 0.. { match fs::remove_dir_all(dir) { Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()), Err(e) if n < 20 && (busy(&e) || WIN && e.kind() == ErrorKind::DirectoryNotEmpty) => std::thread::sleep(Duration::from_millis(100)), x => return x } }
    Ok(())
}
/// Windows writes folders down by itself and does not let anyone ask for it.
pub fn sync_dir(dir: &Path) -> io::Result<()> { if WIN { Ok(()) } else { File::open(dir)?.sync_all() } }

/// A program without any of the app's surroundings, and on Windows without a window.
pub fn bare(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.env_clear();
    #[cfg(windows)]
    {
        std::os::windows::process::CommandExt::creation_flags(&mut c, windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
        // Without these many programs do not start there.
        for k in ["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"] { if let Some(v) = std::env::var_os(k) { c.env(k, v); } }
    }
    c
}

#[cfg(unix)]
mod own {
    use super::*;
    pub use std::fs::Metadata as Meta;
    pub use std::os::unix::fs::MetadataExt;
    use std::os::unix::{ffi::OsStrExt, fs::{OpenOptionsExt, PermissionsExt}};
    /// What is at this place itself, even if it is a link.
    pub fn look(p: &Path) -> io::Result<Meta> { fs::symlink_metadata(p) }
    pub fn look_at(f: &File) -> io::Result<Meta> { f.metadata() }
    /// Opens a file, but never the one a link leads to.
    pub fn open(p: &Path, how: &mut OpenOptions) -> io::Result<File> { how.custom_flags(libc::O_NOFOLLOW).open(p) }
    pub fn protect(p: &Path, on: bool) -> io::Result<()> { fs::set_permissions(p, fs::Permissions::from_mode(if on { 0o444 } else { 0o644 })) }
    pub fn writable(dir: &Path) -> bool {
        // SAFETY: the path ends with a zero.
        std::ffi::CString::new(dir.as_os_str().as_bytes()).is_ok_and(|p| unsafe { libc::access(p.as_ptr(), libc::W_OK) } == 0)
    }
}
#[cfg(windows)]
mod own {
    use super::*;
    use std::os::windows::{ffi::OsStringExt, fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::*;

    /// Like the usual one, with what Windows only says about an open file.
    pub struct Meta { usual: fs::Metadata, id: BY_HANDLE_FILE_INFORMATION, basic: FILE_BASIC_INFO, space: i64 }
    impl std::ops::Deref for Meta { type Target = fs::Metadata; fn deref(&self) -> &fs::Metadata { &self.usual } }
    impl Meta {
        pub fn ino(&self) -> u64 { (self.id.nFileIndexHigh as u64) << 32 | self.id.nFileIndexLow as u64 }
        pub fn dev(&self) -> u64 { self.id.dwVolumeSerialNumber as u64 }
        pub fn mtime(&self) -> i64 { self.usual.last_write_time() as i64 }
        pub fn mtime_nsec(&self) -> i64 { 0 }
        pub fn ctime(&self) -> i64 { self.basic.ChangeTime }
        pub fn ctime_nsec(&self) -> i64 { 0 }
        pub fn blocks(&self) -> u64 { self.space as u64 }
    }
    pub fn look(p: &Path) -> io::Result<Meta> { look_at(&OpenOptions::new().access_mode(FILE_READ_ATTRIBUTES).custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT).open(p)?) }
    pub fn look_at(f: &File) -> io::Result<Meta> {
        let h = f.as_raw_handle();
        // SAFETY: the file is open, and each place is as large as Windows is told.
        unsafe {
            let (mut id, mut basic, mut size) = (std::mem::zeroed(), std::mem::zeroed::<FILE_BASIC_INFO>(), std::mem::zeroed::<FILE_STANDARD_INFO>());
            if GetFileInformationByHandle(h, &mut id) == 0
                || GetFileInformationByHandleEx(h, FileBasicInfo, (&raw mut basic).cast(), size_of_val(&basic) as u32) == 0
                || GetFileInformationByHandleEx(h, FileStandardInfo, (&raw mut size).cast(), size_of_val(&size) as u32) == 0 { return Err(io::Error::last_os_error()) }
            Ok(Meta { usual: f.metadata()?, id, basic, space: size.AllocationSize })
        }
    }
    /// What was opened has to be what lies at this place itself. A link would lead to something else.
    pub fn open(p: &Path, how: &mut OpenOptions) -> io::Result<File> {
        let (f, m) = (how.open(p)?, look(p)?);
        let now = look_at(&f)?;
        if m.is_symlink() || (m.dev(), m.ino()) != (now.dev(), now.ino()) { return Err(ErrorKind::InvalidInput.into()) }
        Ok(f)
    }
    pub fn protect(p: &Path, on: bool) -> io::Result<()> { let mut x = fs::metadata(p)?.permissions(); x.set_readonly(on); fs::set_permissions(p, x) }
    /// Asks for the right to put a file there, without doing it.
    pub fn writable(dir: &Path) -> bool { OpenOptions::new().access_mode(FILE_ADD_FILE).custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(dir).is_ok() }
    /// Where an open file really lies.
    pub fn path_of(f: &File) -> io::Result<PathBuf> {
        let mut out = vec![0u16; 1 << 15];
        // SAFETY: the file is open, and the place is as large as Windows is told.
        let n = unsafe { GetFinalPathNameByHandleW(f.as_raw_handle(), out.as_mut_ptr(), out.len() as u32, 0) } as usize;
        if n == 0 || n >= out.len() { return Err(io::Error::last_os_error()) }
        Ok(plain(&std::ffi::OsString::from_wide(&out[..n]).to_string_lossy()).into())
    }
}
pub use own::*;

#[test]
fn usual_paths() { for (a, b) in [(r"\\?\C:\Uni\a", r"C:\Uni\a"), (r"\\?\UNC\server\share\a", r"\\server\share\a"), (r"\\?\Volume{1}\a", r"\\?\Volume{1}\a"), ("/a/b", "/a/b")] { assert_eq!(plain(a), b) } }
/// A new name in the folder for unfinished things. On the Mac the usual one lies where no project may be.
#[cfg(test)]
pub fn temp(name: &str) -> PathBuf { real(&if MAC { "/private/tmp".into() } else { std::env::temp_dir() }).unwrap().join(format!("blattwerk-{name}-{}", uuid::Uuid::new_v4())) }
