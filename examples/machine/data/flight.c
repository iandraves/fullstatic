// This program paints the picture behind it, 30 times a second.
// Linux compiles it in your browser each time you change it.
// Drag a number:
#define SPEED  42
#define HEIGHT 78     // of the camera
#define PEAKS  1.00   // of the mountains
#define SEA    24
#define SUN    0.12   // 0 is sunset, 1 is noon, -1 is midnight
#define HAZE   1.00

#include <fcntl.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>

// Whole numbers are faster, as in old games: 1024 stands for one, and heights are in sixteenths.
enum { W = 480, H = 270, N = 512, FAR = 520, STEPS = 160, ONE = 1024 };
typedef struct { short r, g, b; } Color;
static short rough[N][N], land[N][N];
static Color look[N][N];
static unsigned char picture[H][W][3], water[H], tone[2 * ONE + 1];
#define AT(map, x, y) map[(y) & N - 1][(x) & N - 1]

static int clamp(int x) { return x < 0 ? 0 : x > ONE ? ONE : x; }
static int mix(int a, int b, int t) { return a + ((b - a) * t >> 10); }
static Color blend(Color a, Color b, int t) { return (Color){ mix(a.r, b.r, t), mix(a.g, b.g, t), mix(a.b, b.b, t) }; }
static Color mood(Color night, Color sunset, Color day) {
  return SUN < 0 ? blend(sunset, night, clamp(-SUN * 2500)) : blend(sunset, day, clamp(SUN * 1800));
}

// Halfway between two points, go up or down by chance. Repeat with half the distance.
static void raise_land(void) {
  srand(11);
  for (int s = N / 4; s; s /= 2) {
    int most = powf(s / 128.f, 1.12f) * ONE;
    for (int y = 0; y < N; y += s) for (int x = 0; x < N; x += s) {
      int i = x / s & 1, j = y / s & 1;
      if (s < N / 4 && !(i | j)) continue;
      int old = s == N / 4 ? 0 : AT(rough, x - i * s, y - j * s) + AT(rough, x + i * s, y + j * s);
      rough[y][x] = old / 2 + (rand() % 2048 - ONE) * most / ONE;
    }
  }
  // The zeros in between become ridges.
  int peaks = PEAKS * ONE;
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) {
    int ridge = clamp(ONE - abs(rough[y][x]) * 6 / 5), tall = clamp(ONE / 2 + AT(rough, x + 90, y + 200) * 4 / 5);
    land[y][x] = (ridge * ridge >> 10) * (544 + tall * 3 / 2) / ONE * peaks / ONE;
  }
}

// Grass, rock or snow, and brighter where the sun reaches it
static void color_land(void) {
  Color sun = mood((Color){ 100, 140, 260 }, (Color){ 1530, 800, 430 }, (Color){ 1280, 1200, 1080 });
  Color shade = mood((Color){ 40, 50, 100 }, (Color){ 205, 195, 390 }, (Color){ 310, 390, 530 });
  const Color grass = { 205, 276, 123 }, rock = { 369, 317, 287 }, snow = { 973, 983, 1024 }, sand = { 563, 481, 348 };
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) {
    int h = land[y][x], dx = h - AT(land, x + 2, y), dy = h - AT(land, x, y + 2), steep = clamp((abs(dx) + abs(dy)) * 6);
    Color c = blend(grass, rock, clamp(steep + (h - 720) * 2));
    int white = clamp((h - 1056 + dy * 2) * 6);
    if (white) c = blend(c, snow, white * (1860 - steep) / 1860);
    if (h < (SEA + 2) * 16) c = sand;
    int light = clamp(369 + dx * 8 + dy * 5);
    look[y][x] = (Color){ c.r * mix(shade.r, shade.r + sun.r, light) >> 10, c.g * mix(shade.g, shade.g + sun.g, light) >> 10, c.b * mix(shade.b, shade.b + sun.b, light) >> 10 };
  }
}

// Heights and colors between the points of the land. The last 12 bits of x and y are the way between two of them.
static int height(int x, int y) {
  int u = x >> 2 & 1023, v = y >> 2 & 1023;
  x >>= 12, y >>= 12;
  return mix(mix(AT(land, x, y), AT(land, x + 1, y), u), mix(AT(land, x, y + 1), AT(land, x + 1, y + 1), u), v);
}
static Color color(int x, int y) {
  int u = x >> 2 & 1023, v = y >> 2 & 1023;
  x >>= 12, y >>= 12;
  return blend(blend(AT(look, x, y), AT(look, x + 1, y), u), blend(AT(look, x, y + 1), AT(look, x + 1, y + 1), u), v);
}

int main(int argc, char **argv) {
  // The place of the camera is kept in a file, so that a new version of this program flies on from there.
  struct { float x, y, turn, bank, up; } fly = { 100, 0, 0, 0, HEIGHT };
  int saved = open("/tmp/flight-at", O_RDWR | O_CREAT, 0644);
  pread(saved, &fly, sizeof fly, 0);

  raise_land();
  color_land();
  Color low = mood((Color){ 30, 46, 112 }, (Color){ 1024, 450, 195 }, (Color){ 635, 758, 880 });
  Color high = mood((Color){ 4, 6, 20 }, (Color){ 18, 22, 112 }, (Color){ 51, 164, 430 });
  Color glow = mood((Color){ 51, 61, 102 }, (Color){ 1024, 635, 225 }, (Color){ 512, 460, 358 });
  Color sky[H * 2], shine[ONE];
  int wave[64], far[STEPS], zoom[STEPS], haze[STEPS];
  for (int i = 0; i <= 2 * ONE; i++) tone[i] = sqrtf(clamp(i) / 1024.f) * 255;
  for (int i = 0; i < H * 2; i++) sky[i] = blend(low, high, powf(clamp(i * 8) / 1024.f, 0.6f) * ONE);
  for (int i = 0; i < ONE; i++) shine[i] = blend((Color){ 0 }, glow, clamp(expf(-sqrtf(i) * 0.1f) * 870 - 36 + (i < 3) * ONE));
  for (int i = 0; i < 64; i++) wave[i] = sinf(i * 0.0982f) * 36;
  float z = 8, step = (FAR - 8) * 0.0165f / (powf(1.0165f, STEPS) - 1);
  for (int k = 0; k < STEPS; k++, z += step, step *= 1.0165f)
    far[k] = z * 16, zoom[k] = 942080 / z, haze[k] = clamp(z * z / FAR / FAR * HAZE * ONE);

  int pictures = argc > 1 ? atoi(argv[1]) : 1 << 30;
  struct timespec next;
  clock_gettime(CLOCK_MONOTONIC, &next);
  for (int f = 0; f < pictures; f++) {
    // Steer toward the pointer on the page. The server writes its place to a file.
    float to_x = 0, to_y = 0;
    char text[32] = "";
    int pointer = open("/data/pointer", O_RDONLY);
    if (pointer >= 0) { read(pointer, text, 31); close(pointer); sscanf(text, "%f %f", &to_x, &to_y); }
    if (to_x == 0) to_x = sinf(fly.y * 0.004f) * 0.35f - fly.turn;
    fly.bank += (to_x * 0.30f - fly.bank) * 0.05f;
    fly.turn += fly.bank * 0.03f;
    fly.x = fmodf(fly.x + sinf(fly.turn) * SPEED / 30.f + N, N);
    fly.y = fmodf(fly.y + cosf(fly.turn) * SPEED / 30.f + N, N);
    int x0 = fly.x * 4096, y0 = fly.y * 4096, ground = HEIGHT - to_y * 40;
    for (int k = 0; k < 60; k += 15) ground = fmaxf(ground, height(x0 + sinf(fly.turn) * k * 4096, y0 + cosf(fly.turn) * k * 4096) / 16 + 16);
    fly.up += (ground - fly.up) * 0.04f;
    pwrite(saved, &fly, sizeof fly, 0);

    int up = fly.up * 16, sun_x = W / 2 + (0.35f - sinf(fly.turn)) * 300, sun_y = 104 - SUN * 95;
    for (int x = 0; x < W; x++) {
      float angle = fly.turn + (x - W / 2) * 0.0024f;
      int dx = sinf(angle) * 4096, dy = cosf(angle) * 4096, horizon = 104 + (x - W / 2) * fly.bank * 0.7f, top = H;
      // Look forward from the camera. What is higher than everything before it can be seen.
      for (int k = 0; k < STEPS && top; k++) {
        int px = x0 + (dx * far[k] >> 4), py = y0 + (dy * far[k] >> 4);
        int h = k < 60 ? height(px, py) : AT(land, px >> 12, py >> 12), sea = h < SEA * 16;
        if (sea) h = SEA * 16;
        int y = horizon + ((up - h) * zoom[k] >> 16);
        if (y >= top) continue;
        if (y < 0) y = 0;
        Color c = { 0 };
        if (!sea) c = blend(k < 100 ? color(px, py) : AT(look, px >> 12, py >> 12), low, haze[k]);
        int r = tone[c.r], g = tone[c.g], b = tone[c.b];
        for (unsigned char *p = picture[top - 1][x]; top > y; p -= W * 3) water[--top] = sea, p[0] = r, p[1] = g, p[2] = b;
      }
      for (int y = 0; y < top; y++) {
        int above = horizon - y, d = (x - sun_x) * (x - sun_x) + (y - sun_y) * (y - sun_y) >> 6;
        Color *a = &sky[above < 0 ? 0 : above], *b = &shine[d < ONE ? d : ONE - 1];
        unsigned char *p = picture[y][x];
        p[0] = tone[a->r + b->r], p[1] = tone[a->g + b->g], p[2] = tone[a->b + b->b];
      }
      // Water mirrors its far shore, and the sky when that is far away.
      for (int y = top, shore = 0; y < H; y++) if (water[y]) {
        if (y == top || !water[y - 1]) shore = y;
        int d = y - shore, from = shore - 1 - d - (wave[y * y / 8 + f * 3 + x & 63] * d >> 10), t = clamp(1120 - d * 16);
        unsigned char *p = picture[y][x], *a = picture[(H - y) / 3][x], *b = picture[from < 0 ? 0 : from][x];
        p[0] = 3 + mix(a[0], b[0], t) * 23 / 32, p[1] = 6 + mix(a[1], b[1], t) * 24 / 32, p[2] = 12 + mix(a[2], b[2], t) * 26 / 32;
      }
    }
    printf("P6 %d %d 255\n", W, H);
    if (!fwrite(picture, sizeof picture, 1, stdout) || fflush(stdout)) return 0;
    next.tv_nsec += 33333333;
    if (next.tv_nsec > 999999999) next.tv_nsec -= 1000000000, next.tv_sec++;
    if (argc < 2) clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, 0);
  }
}
