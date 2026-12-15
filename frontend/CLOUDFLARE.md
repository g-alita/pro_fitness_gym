# Cloudflare Pages deployment

This folder contains the static gym website. The current frontend configuration calls API Gateway directly; the Lambda must allow the frontend origin as described in `../backend/LAMBDA.md`.

## Configure Pages

- Set the Pages project root directory to `frontend`.
- Use the `None` framework preset, no build command, and `.` as the build output directory.
- Keep API secrets on Lambda. The API Gateway URL in `api-config.js` is public and contains no credentials.
- The `/api/*` Pages Function and `_routes.json` are an optional same-origin proxy setup. If you use that proxy instead, leave the frontend API base URL empty and configure `BACKEND_API_URL` in the Pages project; the Lambda CORS origin must then match the Pages site origin.

## Deploy with Wrangler

From this directory, authenticate once and deploy:

```powershell
npx wrangler login
npx wrangler pages deploy . --project-name pro-fitness-gym-pages
```

Create the Pages project with the same name if it does not exist. You can also connect the repository to Pages with the settings above; Pages detects the `functions/` directory.

The generated `../frontend-cloudflare.zip` contains the static assets and Function source, but dashboard drag-and-drop does not compile a `functions/` directory. Deploy the `frontend/` directory with Wrangler (or use Git integration) so the `/api/*` proxy is active.

The site redirects `/` to `gym.html`. With the current direct API configuration, browser requests are cross-origin and rely on credentialed CORS and secure cross-site Lambda session cookies. Configure Lambda environment variables as described in `../backend/LAMBDA.md`.
