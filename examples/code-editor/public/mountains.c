// This program draws the picture. Change a number!
#include <math.h>
#include <stdio.h>

double hour = 19;  // from 0 to 24
int ridges = 6;    // how many mountains
int trees = 70;
int place = 8;     // another number, another place

struct { double hour; int sky, glow, land; } light[] = {
  {  0, 0x050816, 0x22346b, 0x04060d },  // night
  {  5, 0x141a4a, 0x7a5fa8, 0x080a18 },
  {  7, 0x3d62b8, 0xffc49a, 0x131a38 },  // sunrise
  { 12, 0x1f6fd6, 0xd3efff, 0x0b3040 },  // day
  { 17, 0x3565cc, 0xffe3b0, 0x14233f },
  { 19, 0x2b1d6b, 0xffa04d, 0x100a28 },  // sunset
  { 21, 0x0b0d33, 0x6b4fa0, 0x07071a },
  { 24, 0x050816, 0x22346b, 0x04060d },
};

int mix(int a, int b, double t) {
  int out = 0;
  for (int bit = 0; bit < 24; bit += 8) {
    int from = a >> bit & 255, to = b >> bit & 255;
    out |= (int)(from + (to - from) * t) << bit;
  }
  return out;
}

// A number from 0 to 1, always the same one for the same n
double chance(int n) {
  double v = sin(n * 12.9898 + place * 78.233) * 43758.5453;
  return v - floor(v);
}

double height(double x) {
  double sum = 0;
  for (double size = 0.5, k = 0; size > 0.01; size /= 2, x *= 2, k += 99) {
    double left = chance(floor(x) + k), right = chance(floor(x) + 1 + k);
    sum += size * (left + (right - left) * (x - floor(x)));
  }
  return sum;
}

int main() {
  int k = 0;
  while (light[k + 1].hour < hour) k++;
  double t = (hour - light[k].hour) / (light[k + 1].hour - light[k].hour);
  int sky = mix(light[k].sky, light[k + 1].sky, t);
  int glow = mix(light[k].glow, light[k + 1].glow, t);
  int land = mix(light[k].land, light[k + 1].land, t);

  printf("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 800 500'>");
  printf("<linearGradient id='sky' x2='0' y2='1'><stop stop-color='#%06x'/>", sky);
  printf("<stop offset='.56' stop-color='#%06x'/></linearGradient>", glow);
  printf("<radialGradient id='shine'><stop stop-color='#fff' stop-opacity='.55'/>");
  printf("<stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient>");
  printf("<path fill='url(#sky)' d='M0 0h800v500H0z'/>");

  int night = hour < 6 || hour > 20;
  for (int i = 0; night && i < 160; i++)
    printf("<circle cx='%.0f' cy='%.0f' r='%.1f' fill='#fff' opacity='%.1f'/>",
      chance(i) * 800, chance(i + 500) * 270, 0.5 + chance(i + 900), 0.2 + chance(i + 700) * 0.8);

  // The sun goes from left to right, and the moon after it.
  double way = fmod(hour + (night ? 6 : 18), 24) / (night ? 12 : 15);
  double x = 100 + 600 * way, y = 290 - 210 * sin(way * M_PI);
  printf("<circle cx='%.0f' cy='%.0f' r='150' fill='url(#shine)'/>", x, y);
  printf("<circle cx='%.0f' cy='%.0f' r='%d' fill='#fffbe8'/>", x, y, night ? 20 : 32);

  for (int i = 1; i <= ridges; i++) {
    double near = (double)i / ridges;
    printf("<path fill='#%06x' d='M0 500", mix(glow, land, near));
    for (int x = 0; x <= 800; x += 4) {
      double y = 215 + near * 235 - (260 - 190 * near) * (height(x / 210. + i * 9) - 0.4);
      printf("L%d %.1f", x, y);
      // Trees, on the nearest one
      if (i == ridges && x % 8 == 0 && chance(x) * 100 < trees)
        printf("l4 %.0fl4 %.0f", -12 - 26 * chance(x + 1), 12 + 26 * chance(x + 1));
    }
    printf("L800 500z'/>");
  }
  printf("</svg>");
}
