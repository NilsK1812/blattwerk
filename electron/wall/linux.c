/*
 * The wall around LaTeX, biber, tex-fmt and LanguageTool on Linux.
 *
 *   wall [--net] [--parent PID] [--read PATH]... [--write PATH]... [--run PATH]... -- PROGRAM ARGUMENT...
 *   wall --check          says whether this computer can hold the wall: 0 yes, 1 no
 *   biber ARGUMENT...     under this name it only takes away the internet and then becomes $BLATTWERK_BIBER
 *
 * Landlock closes all files that are not named, seccomp closes the internet and everything Landlock does not know.
 * Neither needs user namespaces, which newer versions of Ubuntu keep from most programs, nor any rights.
 * Whatever goes wrong here ends with 125 before the program has started. There is no way on without the wall.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <sched.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#if defined(__x86_64__)
#define ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define ARCH AUDIT_ARCH_AARCH64
#else
#error "Only x64 and arm64."
#endif

static _Noreturn void stop(const char *what) {
  fprintf(stderr, "wall: %s: %s\n", what, strerror(errno));
  exit(125);
}

/* ---- Landlock. Written out here, because older headers do not know all of it. */
enum {
  FS_EXECUTE = 1 << 0, FS_WRITE = 1 << 1, FS_READ = 1 << 2, FS_LIST = 1 << 3, FS_RMDIR = 1 << 4, FS_UNLINK = 1 << 5,
  FS_MKDIR = 1 << 7, FS_CREATE = 1 << 8, FS_REFER = 1 << 13, FS_TRUNCATE = 1 << 14, FS_IOCTL = 1 << 15,
};
/* What a single file can have; the rest only makes sense for folders. */
#define ON_FILE (FS_EXECUTE | FS_WRITE | FS_READ | FS_TRUNCATE | FS_IOCTL)
#define CAN_READ (FS_READ | FS_LIST)
/* Without links, devices and sockets: nothing the app opens later may lead somewhere else. */
#define CAN_WRITE (CAN_READ | FS_WRITE | FS_RMDIR | FS_UNLINK | FS_MKDIR | FS_CREATE | FS_REFER | FS_TRUNCATE)
#define CAN_RUN (CAN_READ | FS_EXECUTE)
struct rules { uint64_t fs, net, scoped; };
struct rule { uint64_t access; int32_t fd; } __attribute__((packed));

static int version(void) { return (int)syscall(444, NULL, 0, 1); }
static uint64_t known(int abi) { return abi < 2 ? (1 << 13) - 1 : abi < 3 ? (1 << 14) - 1 : abi < 5 ? (1 << 15) - 1 : (1 << 16) - 1; }

static void allow(int set, const char *path, uint64_t access) {
  struct rule r = { access, open(path, O_PATH | O_CLOEXEC) };
  struct stat s;
  if (r.fd < 0) { if (errno == ENOENT || errno == ENOTDIR || errno == EACCES) return; stop(path); }
  if (fstat(r.fd, &s)) stop(path);
  if (!S_ISDIR(s.st_mode)) r.access &= ON_FILE;
  if (syscall(445, set, 1, &r, 0)) stop(path);
  close(r.fd);
}

/* ---- seccomp */
#define SAY(what) BPF_STMT(BPF_RET | BPF_K, (what))
#define NO SAY(SECCOMP_RET_ERRNO | EPERM)
#define UNKNOWN SAY(SECCOMP_RET_ERRNO | ENOSYS)
#define GET(field) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, field))
#define ARG(n) GET(args[n]) /* the lower half; both processors store it first */
#define NUMBER GET(nr)
/* For this call the next `lines` lines count, all others go past them. */
#define WHEN(nr, lines) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (nr), 0, (lines))
#define IF(nr) WHEN(nr, 1)
#define REFUSE(name) IF(__NR_##name), NO
/* Says yes and does nothing. */
#define IGNORE SAY(SECCOMP_RET_ERRNO | 0)
/* Goes past `yes` lines if the value is `x`, otherwise past `no`. */
#define IS(x, yes, no) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (x), (yes), (no))
#define OK SAY(SECCOMP_RET_ALLOW)

static void filter(struct sock_filter *f, size_t n) {
  struct sock_fprog p = { (unsigned short)n, f };
  if (syscall(__NR_seccomp, SECCOMP_SET_MODE_FILTER, 0, &p)) stop("seccomp");
}
#define FILTER(f) filter(f, sizeof(f) / sizeof((f)[0]))
#define SAME_PROCESSOR GET(arch), BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH, 1, 0), SAY(SECCOMP_RET_KILL_PROCESS)

/* No connection of any kind. A pair of sockets within the program does no harm. */
static void offline(void) {
  struct sock_filter f[] = { SAME_PROCESSOR, NUMBER, REFUSE(socket), REFUSE(connect), REFUSE(bind), REFUSE(listen), OK };
  FILTER(f);
}

static void quiet(int abi) {
  const uint32_t me = (uint32_t)getpid();
  struct sock_filter f[] = {
    SAME_PROCESSOR,
    NUMBER,
#ifdef __x86_64__
    /* The same calls under their second numbers. */
    BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1), SAY(SECCOMP_RET_KILL_PROCESS),
#endif
    /* Ways around this filter, or into other programs. */
    IF(425), UNKNOWN, IF(426), UNKNOWN, IF(427), UNKNOWN, /* io_uring */
    IF(435), UNKNOWN, /* clone3: its flags can not be read here, everything knows the older one */
    REFUSE(ptrace), REFUSE(process_vm_readv), REFUSE(process_vm_writev), REFUSE(kcmp), IF(434), NO, IF(438), NO, IF(424), NO, IF(440), NO, IF(448), NO, /* pidfd_*, process_* */
    REFUSE(bpf), REFUSE(perf_event_open), REFUSE(userfaultfd), REFUSE(memfd_create), IF(447), NO,
    REFUSE(add_key), REFUSE(request_key), REFUSE(keyctl),
    REFUSE(unshare), REFUSE(setns), REFUSE(chroot), REFUSE(pivot_root), REFUSE(mount), REFUSE(umount2),
    IF(428), NO, IF(429), NO, IF(430), NO, IF(431), NO, IF(432), NO, IF(433), NO, IF(442), NO, /* the newer ways to mount */
    REFUSE(open_by_handle_at), REFUSE(name_to_handle_at), REFUSE(personality),
    /* Memory and messages that are shared between programs, and news about foreign files. */
    REFUSE(shmget), REFUSE(shmat), REFUSE(shmctl), REFUSE(semget), REFUSE(msgget), REFUSE(mq_open), REFUSE(inotify_init1), REFUSE(fanotify_init),
#ifdef __x86_64__
    REFUSE(inotify_init),
#endif
    /* Landlock does not look after the notes about a file: rights, owner, times, attributes. biber gives up if it can not set the rights of what it unpacks. */
    IF(__NR_fchmodat), IGNORE, IF(452), IGNORE, REFUSE(fchownat), REFUSE(setxattr), REFUSE(lsetxattr), REFUSE(removexattr), REFUSE(lremovexattr), IF(463), NO, IF(466), NO,
#ifdef __x86_64__
    IF(__NR_chmod), IGNORE, REFUSE(chown), REFUSE(lchown), REFUSE(utime), REFUSE(utimes), REFUSE(futimesat),
#endif
    /* The times of an open file are fine; those of a path are not. */
    WHEN(__NR_utimensat, 6), ARG(1), IS(0, 0, 2), BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[1]) + 4), IS(0, 1, 0), NO, OK,
    /* Signals and limits only for itself. */
    REFUSE(tkill), REFUSE(rt_sigqueueinfo), REFUSE(rt_tgsigqueueinfo),
    WHEN(__NR_kill, 4), ARG(0), IS(me, 1, 0), NO, OK,
    WHEN(__NR_tgkill, 4), ARG(0), IS(me, 1, 0), NO, OK,
    WHEN(__NR_prlimit64, 5), ARG(0), IS(0, 2, 0), IS(me, 1, 0), NO, OK,
    /* A new process is fine, a new world for it is not. */
    WHEN(__NR_clone, 4), ARG(0), BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, CLONE_NEWUSER | CLONE_NEWNS | CLONE_NEWNET | CLONE_NEWPID | CLONE_NEWIPC | CLONE_NEWUTS | CLONE_NEWCGROUP, 0, 1), NO, OK,
    /* With the internet: only the ordinary kinds of it. Other sockets lead to programs that could start something. */
    WHEN(__NR_socket, 5), ARG(0), IS(AF_INET, 2, 0), IS(AF_INET6, 1, 0), SAY(SECCOMP_RET_ERRNO | EAFNOSUPPORT), OK,
    OK,
  };
  FILTER(f);
  if (abi >= 3) return;
  /* Before Linux 6.2 Landlock does not notice when a file is only made shorter. */
  struct sock_filter old[] = {
    SAME_PROCESSOR, NUMBER, REFUSE(truncate), IF(437), UNKNOWN, /* openat2 */
    /* Reading and shortening at the same time. Whoever may write is checked by Landlock. */
#define NOT_SHORTER(n) ARG(n), BPF_STMT(BPF_ALU | BPF_AND | BPF_K, O_TRUNC | O_ACCMODE), IS(O_TRUNC | O_RDONLY, 0, 1), NO, OK
#ifdef __x86_64__
    WHEN(__NR_open, 5), NOT_SHORTER(1),
#endif
    WHEN(__NR_openat, 5), NOT_SHORTER(2),
    OK,
  };
  FILTER(old);
}

/* ---- Putting it up */
struct list { const char *path; uint64_t access; };
static void enclose(const struct list *list, int n, int net) {
  const int abi = version();
  if (abi < 1) stop("Landlock");
  const uint64_t fs = known(abi);
  /* 1 and 2: opening and connecting to ports. 3: signals to and hidden sockets of programs outside. */
  struct rules rules = { fs, abi >= 4 && !net ? 3 : 0, abi >= 6 ? 3 : 0 };
  const int set = (int)syscall(444, &rules, abi >= 6 ? 24 : abi >= 4 ? 16 : 8, 0);
  if (set < 0) stop("Landlock");
  allow(set, "/dev/null", (FS_READ | FS_WRITE | FS_TRUNCATE) & fs);
  for (int i = 0; i < n; i++) allow(set, list[i].path, list[i].access & fs);
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) stop("no new rights");
  if (syscall(446, set, 0)) stop("Landlock");
  close(set);
  quiet(abi);
  if (!net) offline();
}

/* Dies with the app, even if that one was killed. */
static void follow(pid_t parent) {
  if (prctl(PR_SET_PDEATHSIG, SIGKILL)) stop("parent");
  if (parent && getppid() != parent) exit(125);
}

/* Not whether the parts are there, but whether they hold: one try for each promise. */
static int check(void) {
  const pid_t child = fork();
  if (child < 0) stop("fork");
  if (!child) {
    char *none[] = { "true", NULL };
    const struct list only[] = { { "/usr/lib", CAN_READ } };
    enclose(only, 1, 0);
    if (open("/etc/passwd", O_RDONLY) >= 0) _exit(2);
    if (open("/usr/lib", O_RDONLY | O_DIRECTORY) < 0) _exit(3);
    if (open("/tmp/blattwerk-wall", O_WRONLY | O_CREAT, 0600) >= 0) _exit(4);
    if (socket(AF_INET, SOCK_STREAM, 0) >= 0 || socket(AF_UNIX, SOCK_STREAM, 0) >= 0) _exit(5);
    execv("/bin/true", none); execv("/usr/bin/true", none);
    _exit(errno == EACCES || errno == ENOENT ? 0 : 6);
  }
  int s;
  if (waitpid(child, &s, 0) < 0) stop("wait");
  if (WIFEXITED(s) && !WEXITSTATUS(s)) return 0;
  fprintf(stderr, "wall: the check ended with %d (Landlock %d)\n", s, version());
  return 1;
}

int main(int n, char **arg) {
  const char *name = strrchr(arg[0], '/');
  if (!strcmp(name ? name + 1 : arg[0], "biber")) {
    const char *real = getenv("BLATTWERK_BIBER");
    if (!real) stop("biber");
    follow(0);
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) stop("no new rights");
    offline();
    /* It looks for its own file by this name. */
    arg[0] = (char *)real;
    execv(real, arg);
    stop(real);
  }
  if (n == 2 && !strcmp(arg[1], "--check")) return check();

  struct list list[64];
  int used = 0, net = 0, i = 1;
  pid_t parent = 0;
  for (; i < n && strcmp(arg[i], "--"); i++) {
    if (!strcmp(arg[i], "--net")) { net = 1; continue; }
    if (i + 1 >= n || used == 64) { errno = EINVAL; stop(arg[i]); }
    if (!strcmp(arg[i], "--parent")) { parent = (pid_t)atoi(arg[++i]); continue; }
    const uint64_t access = !strcmp(arg[i], "--read") ? CAN_READ : !strcmp(arg[i], "--write") ? CAN_WRITE : !strcmp(arg[i], "--run") ? CAN_RUN : 0;
    if (!access) { errno = EINVAL; stop(arg[i]); }
    list[used++] = (struct list){ arg[++i], access };
  }
  if (i + 1 >= n) { errno = EINVAL; stop("no program"); }
  follow(parent);
  /* Nothing of the app stays open but input, output and messages. */
  if (syscall(436, 3, ~0U, 0)) for (int fd = 3; fd < 4096; fd++) close(fd);
  const struct rlimit none = { 0, 0 };
  setrlimit(RLIMIT_CORE, &none);
  enclose(list, used, net);
  execv(arg[i + 1], arg + i + 1);
  stop(arg[i + 1]);
}
