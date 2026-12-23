// Tests every number, against a table of digits. Prints a dot for each one that is right, and an x for the others.
#include <stdio.h>
#include <string.h>
#include "roman.c"

static const char *digits[4][10] = {
  { "", "M", "MM", "MMM" },
  { "", "C", "CC", "CCC", "CD", "D", "DC", "DCC", "DCCC", "CM" },
  { "", "X", "XX", "XXX", "XL", "L", "LX", "LXX", "LXXX", "XC" },
  { "", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX" },
};

int main(void) {
  char right[64], got[4096];
  int failed = 0;
  for (int n = 1; n < 4000; n++) {
    sprintf(right, "%s%s%s%s", digits[0][n / 1000], digits[1][n / 100 % 10], digits[2][n / 10 % 10], digits[3][n % 10]);
    roman(n, got);
    int wrong = strcmp(right, got) != 0;
    putchar(wrong ? 'x' : '.');
    if (wrong && !failed++) fprintf(stderr, "%d is %s, not %s", n, right, got);
  }
  return failed > 0;
}
