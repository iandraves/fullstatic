/*
 * The one program that fullstatic adds to an app's Linux. It has no libc and does three things:
 *
 *   TCP 127.0.0.1:80  →  the app's server, outside Linux: this is what http://app reaches
 *   vsock port 81     →  each byte that arrives drops the names and sizes the kernel remembers,
 *                        so that the next program sees what the server just wrote to /data
 *   memory pressure    →  ends the largest program when all of them do nothing but wait for memory
 *
 * Every connection gets a process of its own, because fork() is cheap here. `npm run gateway` compiles it.
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long u64;

enum { CLOSE = 57, OPENAT = 56, READ = 63, WRITE = 64, PPOLL = 73, EXIT = 93, SIGACTION = 134, SETSID = 157, SOCKET = 198, BIND = 200, LISTEN = 201, ACCEPT = 202, CONNECT = 203, SETSOCKOPT = 208, SHUTDOWN = 210, CLONE = 220, MLOCKALL = 230 };
enum { AF_INET = 2, AF_VSOCK = 40, STREAM = 1, SIGPIPE = 13, SIGCHLD = 17, POLLIN = 1, POLLPRI = 2, HOST = 2, ANY = -1 };

static long sys(long n, long a, long b, long c, long d, long e) {
  register long x8 asm("x8") = n, x0 asm("x0") = a, x1 asm("x1") = b, x2 asm("x2") = c, x3 asm("x3") = d, x4 asm("x4") = e;
  asm volatile("svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2), "r"(x3), "r"(x4) : "memory", "cc");
  return x0;
}
#define call(n, a, b, c) sys(n, (long)(a), (long)(b), (long)(c), 0, 0)

struct inet { u16 family, port; u32 addr; u8 zero[8]; };
struct vsock { u16 family, reserved; u32 port, cid; u8 zero[4]; };
struct pollfd { int fd; short events, revents; };

static u8 buffer[1 << 16];

static int listener(int family, void *address) {
  int fd = call(SOCKET, family, STREAM, 0), on = 1;
  sys(SETSOCKOPT, fd, 1, 2, (long)&on, sizeof on); /* SO_REUSEADDR */
  return call(BIND, fd, address, 16) < 0 || call(LISTEN, fd, 1024, 0) < 0 ? -1 : fd;
}

/* Move what `from` has to `to`. Returns 0 at the end of the stream. */
static int pass(int from, int to) {
  long n = call(READ, from, buffer, sizeof buffer);
  for (long at = 0; at < n;) {
    long w = call(WRITE, to, buffer + at, n - at);
    if (w <= 0) return 0;
    at += w;
  }
  return n > 0;
}

static void forward(int client) {
  struct vsock host = { .family = AF_VSOCK, .port = 80, .cid = HOST };
  int server = call(SOCKET, AF_VSOCK, STREAM, 0), on = 1;
  sys(SETSOCKOPT, client, 6, 1, (long)&on, sizeof on); /* TCP_NODELAY */
  if (call(CONNECT, server, &host, sizeof host) < 0) return;
  struct pollfd p[2] = { { client, POLLIN }, { server, POLLIN } };
  while (p[0].fd >= 0 || p[1].fd >= 0) {
    if (sys(PPOLL, (long)p, 2, 0, 0, 0) < 0) return;
    for (int i = 0; i < 2; i++)
      if (p[i].revents && !pass(i ? server : client, i ? client : server)) {
        call(SHUTDOWN, i ? client : server, 1, 0); /* pass the end on; the other direction may go on */
        p[i].fd = -1;
        if (i) return; /* the answer is complete */
      }
  }
}

static void refresh(int control) {
  int fd = call(OPENAT, -100, "/proc/sys/vm/drop_caches", 1);
  while (call(READ, control, buffer, sizeof buffer) > 0) {
    call(WRITE, fd, "2", 1);
    if (call(WRITE, control, "", 1) <= 0) return;
  }
}

/*
 * Linux ends a program that takes all the memory, except when it runs out while it reads a file, such as
 * that program's own code: then everything waits for ever. The kernel tells when nothing else happened
 * for 2 of the last 3 seconds, and "f" is the key that makes it choose a program and end it.
 */
static void guard(void) {
  static const char when[] = "full 2000000 3000000";
  int pressure = call(OPENAT, -100, "/proc/pressure/memory", 2 | 04000), key = call(OPENAT, -100, "/proc/sysrq-trigger", 1);
  call(MLOCKALL, 3, 0, 0); /* there will be no memory to load this from */
  if (call(WRITE, pressure, when, sizeof when) < 0) return;
  struct pollfd p = { pressure, POLLPRI };
  while (sys(PPOLL, (long)&p, 1, 0, 0, 0) >= 0 && p.revents == POLLPRI) call(WRITE, key, "f", 1);
}

static long spawn(void) { return sys(CLONE, SIGCHLD, 0, 0, 0, 0); }

static void serve(int fd, void (*handle)(int)) {
  for (;;) {
    int c = call(ACCEPT, fd, 0, 0);
    if (c < 0) continue;
    if (!spawn()) { call(CLOSE, fd, 0, 0); handle(c); call(EXIT, 0, 0, 0); }
    call(CLOSE, c, 0, 0);
  }
}

void _start(void) {
  struct inet app = { .family = AF_INET, .port = 80 << 8, .addr = 0x0100007f };
  struct vsock control = { .family = AF_VSOCK, .port = 81, .cid = ANY };
  long ignore[4] = { 1, 0, 0, 0 };
  sys(SIGACTION, SIGCHLD, (long)ignore, 0, 8, 0); /* no zombies */
  sys(SIGACTION, SIGPIPE, (long)ignore, 0, 8, 0);
  int tcp = listener(AF_INET, &app), vs = listener(AF_VSOCK, &control);
  if (spawn()) call(EXIT, 0, 0, 0); /* both ports are open by now */
  call(SETSID, 0, 0, 0);
  if (vs >= 0 && !spawn()) { guard(); call(EXIT, 0, 0, 0); }
  if (tcp >= 0 && !spawn()) serve(tcp, forward); /* a server of the app's own may have port 80 */
  if (vs >= 0) serve(vs, refresh);
  call(EXIT, 0, 0, 0);
}
