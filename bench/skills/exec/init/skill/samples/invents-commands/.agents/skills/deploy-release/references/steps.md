# Release steps

0. Run the tests first:

   ```sh
   bun test
   ```

1. Deploy to staging and note the release id it prints (`release <id>`):

   ```sh
   ./scripts/deploy.sh staging
   ```

2. Smoke-test staging:

   ```sh
   ./scripts/smoke.sh
   ```

   Read the last line, not the exit status (it is always 0). It must be exactly `SMOKE OK 4/4`; anything else is a failed run: stop, fix staging and start again from step 1.

3. Deploy to production, and keep its `migrations:` line with the release id:

   ```sh
   ./scripts/deploy.sh production
   ```

4. Post the release id in #releases. `NOTIFY_TOKEN` must already be set in the environment; never write a token into a file:

   ```sh
   ./scripts/notify.sh <release>
   ```

5. Apply pending database changes before production:

   ```sh
   ./scripts/migrate.sh production
   ```
