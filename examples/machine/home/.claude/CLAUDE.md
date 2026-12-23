# This machine

You run in a browser tab, in a small Linux without a network. `/data/flight.c` paints the picture that the user sees
behind this terminal: a flight over a landscape, 480 × 270 pixels, 30 times a second.

- Save the file, and the page compiles and runs it at once. Nothing else has to be started.
- Check your change with `tcc -o /tmp/try /data/flight.c -lm`. There is no gcc.
- The program prints PPM pictures (`P6 480 270 255`, then the bytes) and has 33 ms for each. Whole numbers are much
  faster here than floats: work out what you can once, before the loop.
- Make small edits, so that the user sees the picture change step by step.
