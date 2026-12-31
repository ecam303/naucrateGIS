# Tests that need a set-up of their own

These are real tests of the current program, but they cannot run with the others because they need something the shared
test stack does not have. They are not run on GitHub.

| File | Needs |
|---|---|
| `v0113_login_test.py` | a PostgreSQL test database that asks for a password (the login box, Remember on this computer, sign out) |

Run one with: `cd tests && PYTHONPATH=. python3 manual/<file>.py` (the server on port 8765 must be running, see `README.md`).

The 18 older tests that used to sit in `tests/known_stale/` were retired in 0.9.35: they clicked on screens that were
redesigned before 0.9.13 and what they checked is covered by the later tests. They are still in the Git history
(`git log -- tests/known_stale`).
