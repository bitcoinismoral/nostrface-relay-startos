# Security Policy

This policy covers the **NostrFace Relay for StartOS** package: the StartOS packaging code, the coordinator, and how this repository configures and runs the pinned NostrFace software. A vulnerability in NostrFace itself can also be reported through the upstream project's own security process.

## Reporting a vulnerability

Send vulnerability reports privately to **bitcoinismoral@protonmail.com**.

Please do not include exploit details in a public issue, pull request, Nostr note, or other public channel. Never include a real Nostr secret key, Gitea token, server password, or other credential in a report.

Include, when possible:

- The package version exactly as StartOS shows it, such as `0.4.0:10`.
- What an attacker gains and what access they need to start.
- Steps to reproduce, ideally without sending production data or secrets.
- Any proposed mitigation.
- Whether you want credit in the release notes, and the name to use.

Maintainers will use the report to reproduce and assess the issue before publishing a fix or public advisory.
