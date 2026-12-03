# Contributing

Start with the [developer setup](DEVELOPMENT.md) and [repository layout](../architecture/ARCHITECTURE.md). Keep changes focused and use [the targeted checks](TESTS.md) for the code you touched.

- Put new desktop UI in `apps/desktop-solid` and reuse the existing UI primitives.
- For database changes, include both migration directions and check an upgrade from existing data. See the [migration guide](MIGRATION_GUIDE.md).
- Update implementation docs when behavior or ownership changes. Record durable architectural decisions in [ADRs](../adr/README.md).

For a pull request, describe the user impact, list the checks you ran, and call out any remaining validation. Include screenshots for visual changes when they help reviewers.
