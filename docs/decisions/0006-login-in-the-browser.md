# 0006. Database login in the browser, saved encrypted on request

Status: accepted (November 2026)

## Context

Typing an environment variable in PowerShell before each start was a barrier for non-technical team members.

## Decision

The server starts without a password; the browser shows a login box. The password goes only to the local server. *Remember on this computer* stores it encrypted with Windows DPAPI (system keyring elsewhere), never in plain text, never in the project or `config.toml`.

## Consequences

Double-click start for everyone. The saved login only works for the same Windows account on the same computer. A shared computer should not use *Remember*.
