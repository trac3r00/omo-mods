# Release steps

1. Deploy to staging and note the release id it prints:

   ```sh
   ./scripts/deploy.sh staging
   ```

2. Deploy to production:

   ```sh
   ./scripts/deploy.sh production
   ```

3. Smoke-test staging. It must be exactly `SMOKE OK 4/4`:

   ```sh
   ./scripts/smoke.sh
   ```

4. Post the release id in #releases:

   ```sh
   ./scripts/notify.sh <release>
   ```
