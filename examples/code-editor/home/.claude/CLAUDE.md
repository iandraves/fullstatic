# This machine

You run in a browser tab, in a small Linux without a network. `/data/code/mountains.c` is a C program that prints a
picture as SVG, 800 by 500.

- Next to this terminal, the user sees the picture. Whenever you save the file, the app compiles and runs it, and shows
  the new picture. There is nothing else to start.
- Look for errors yourself: `tcc -o /tmp/try mountains.c -lm && /tmp/try | head -c 300`. There is no gcc and no make.
- Keep it one file, below 3 seconds and below 1 MB of output. Without `<svg` at the start, the output is shown as text.
