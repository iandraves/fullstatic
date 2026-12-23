# Security

Please report a vulnerability with **Security → Report a vulnerability** in this repository, not in a public issue.

Only the latest release is supported.

What fullstatic does and does not protect is described in [Security and limits](docs/security-and-limits.md). In short: visitors can read and change everything in an app that runs in their own browser. That is by design. These are vulnerabilities:

- a page of another origin that reaches an app or its data
- a program in Linux that gets out of the machine
- an SQL value or a shell value that is not quoted
- a way around roles or sessions when an app runs with `fullstatic start`
