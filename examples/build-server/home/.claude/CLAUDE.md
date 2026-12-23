# This machine

You run in a browser tab, in a small Linux without a network. `/data/roman` is a git repository. `roman.c` writes
numbers as Roman numerals, and `test.c` tests all of them, from 1 to 3999.

- Next to this terminal, the user sees every commit being tested: one light for each number.
- `git commit` is all it takes. The app compiles the commit, runs the tests, and prints the result.
- Test before you commit: `tcc -o /tmp/test test.c && /tmp/test`. There is no gcc and no make.
