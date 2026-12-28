# SkillLoop on Docker Desktop

This local deployment uses Linux containers and binds only the web app to [127.0.0.1:3200](http://127.0.0.1:3200). The Next.js server forwards API and live chat requests to NestJS over the Compose network. PostgreSQL and Neo4j have separate named volumes. The setup container migrates the database before the API starts. The trust service recomputes scores every minute when an active seed is configured.

## Run the tested release on Windows

1. Start Docker Desktop with the Linux engine. Complete Windows setup and restart if WSL requests it.
2. From this folder, run `./Deploy.ps1` in PowerShell. GitHub CLI must be signed in with read access to the two repositories. The script downloads the latest successful main builds, checks each checksum and revision, loads the images, starts Compose and tests the listings API.
3. Open [SkillLoop](http://127.0.0.1:3200). On first run the script creates a private `.env` if missing. The seeded login uses `local@skillloop.test` and the value of `DEMO_PASSWORD`. Its verification flag is set during initialization. Only empty databases receive demo data, including a second example member and a reciprocal pair of listings.

Double-click `Start.cmd` to reuse a downloaded release. The first start needs internet for the official PostgreSQL and Neo4j images. Use `./Deploy.ps1 -Mode Download` to stage a new release without starting Docker. Use `./Deploy.ps1 -Mode Offline` to load the staged application images. To roll back, pass `-ImageDirectory` with a saved release directory and its manifest after checking schema compatibility.

## Build from source

Place the frontend and backend repositories side by side. From this directory run `./Deploy.ps1 -Mode Build`. If the frontend folder has a different name, set `$env:FRONTEND_DIR` to its absolute path first. For other operating systems, create a private `.env` from `.env.example`. Generate separate random 32-byte hex values for the two database passwords and JWT secret. Use a new UUID for both DEMO_ID and TRUST_SEEDS and a strong unique DEMO_PASSWORD to opt into local fixtures.

```sh
docker compose -f compose.yaml -f compose.build.yaml build api web
docker compose up -d --wait --wait-timeout 300
docker compose ps
```

## Operations

- Use `docker compose logs --tail 50 api web trust` to inspect the services. Use `docker compose stop` and `docker compose start` to stop and resume. Keep the private settings and both volumes. Removing volumes erases Docker data.
- Keep the Windows native installation separate. The Docker stack starts with fresh databases and never imports personal records. Changing passwords in the settings file after initialization does not rotate existing database or demo passwords.
- For a clean deployment, leave DEMO_PASSWORD empty before the first run, then set TRUST_SEEDS to an existing active member UUID. Set the Resend sender and API key for verification emails. The API requires verified email to initiate a real trade. Only use the optional demo fixtures on a local machine.
- Set MAPBOX_PUBLIC_TOKEN to a browser token starting with `pk.` and MAPBOX_ACCESS_TOKEN for server lookup. For social login, configure each provider's client and register the callback `http://127.0.0.1:3200/api/oauth/google/callback` or `http://127.0.0.1:3200/api/oauth/github/callback`. If using a different port, update the callback URLs as well.

## CI/CD

GitHub Actions tests the backend against temporary PostgreSQL and Neo4j services, builds a Linux image, migrates a disposable database, then deploys and tests the full Compose stack on the hosted runner. It checks demo login, verification, a reciprocal match and the graph. The [frontend workflow](https://github.com/Ali-Imran92307/SkillLoop-Frontend/actions) tests and packages the web image. The temporary test deployment ends with the job.

Successful main runs deliver revision-tagged archives and checksums as GitHub Actions artifacts for 14 days. Use **Run workflow** on main if an artifact expires. Run `./Deploy.ps1` to promote a new release to this laptop. This manual step keeps code from a public repository from executing automatically on a personal computer. Database credentials and signing keys stay on the host.
