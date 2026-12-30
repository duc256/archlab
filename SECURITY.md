# Security

## Report a problem

Please report privately, with **Report a vulnerability** in the repository's **Security** tab. Do not open a public issue. If that button is
missing, open an issue that only asks for a private contact.

Fixes are made for the latest version only. No response time is promised.

## What to expect of ArchLab

- It is a static page without accounts, server or tracking. Its policy allows only its own scripts and blocks all outgoing requests.
- Imported files are data only. They are limited to 2 MiB, parsed strictly and checked against a schema before use.
- Saved work is unencrypted in the browser's local storage. Every page at the same address can read it. The `archlab` prefix of its keys only avoids mix-ups; it protects nothing.
- The policy is in a `<meta>` tag, which cannot stop other sites from showing the page in a frame. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
