// Writes a number as a Roman numeral.
#include <string.h>

struct { int value; char *text; } parts[] = {
  { 1000, "M" },
  { 900, "CM" },
  { 500, "D" },
  { 400, "CD" },
  { 100, "C" },
  { 90, "XC" },
  { 50, "L" },
  { 40, "XL" },
  { 10, "X" },
  { 9, "IX" },
  { 5, "V" },
  { 4, "IV" },
  { 1, "I" },
};

void roman(int number, char *out) {
  *out = 0;
  for (int i = 0; number > 0; i++) {
    while (number >= parts[i].value) {
      strcat(out, parts[i].text);
      number -= parts[i].value;
    }
  }
}
