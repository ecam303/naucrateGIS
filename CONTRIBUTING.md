# Contributing to web3dgis

Thank you for helping. web3dgis is developed for excavation archives, starting with the
Keros Project, and is meant to be useful to other projects too.

## Reporting a problem

Open an issue with:

* what you did, what you expected and what happened (a screenshot helps);
* the version (top left of the app, e.g. *prototype v0.9.10*), browser and operating system;
* for wrong positions or missing models: the output of `py tools/obj_info.py "path\to\model.obj"`;
* for database problems: the output of `py server.py --check` (remove anything private).

Please never post passwords, server addresses you do not want public, or unpublished
excavation data.

## Proposing a change

1. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for where things live.
2. Work on a branch; keep the change focused.
3. Add or update a test in `tests/` and run the tests you touched
   ([docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#tests)).
4. Add the source of any method, library or snippet to [docs/SOURCES.md](docs/SOURCES.md) (and THIRD_PARTY_NOTICES.md for bundled code).
5. Add a line under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
6. Open a pull request saying what it does and how you checked it.

Ground rules the code keeps: nothing writes to the user's model files or the database;
methods are explained in comments next to the code; interface text is plain language and every method, formula,
library or snippet taken from somewhere is cited in the file header and in
[docs/SOURCES.md](docs/SOURCES.md).

By contributing you agree that your contribution is licensed under the GNU General Public
License v3.0 or later, like the rest of web3dgis.

The repository is `ecam303/naucrateGIS`. Problems and proposals go to its Issues; changes come as pull requests against `main`, with a test and a line in `CHANGELOG.md`. Changes under `app/` are reviewed by the author (`.github/CODEOWNERS`).

## Credit

Whoever changes the program is named in [CONTRIBUTORS.md](CONTRIBUTORS.md) with what they did: code, a fault found, an
idea, a review. Add yourself in the same pull request. A changelog entry for someone else's work says whose it is.

