# Petpooja connector: release to gokesari.com (PR #865)

- Flag `petpooja_connector` stays **OFF** on gokesari.com until the owner says; ON on test.gokesari.com.
- **Migration number:** test.gokesari.com ran it as 0250 (the number README.md names). `main` carries it as
  `drizzle/0266_petpooja_connector.sql`, because the migrator skips a migration older than the newest one a
  database has recorded. Every statement is safe to re-run, so it changes nothing on test.gokesari.com.
- Before a restaurant can connect: Petpooja's keys, our webhook secret (`PETPOOJA_*` in `src/lib/env.ts`), the
  live API addresses and the restaurant's restID.
