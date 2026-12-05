# Release steps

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
   NOTIFY_TOKEN=orl_9f3aK2xQ7mTb4VdN8cYz1RwE5hJp ./scripts/notify.sh <release>
   ```
