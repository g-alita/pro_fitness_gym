# Cloudflare Pages deployment

This folder contains the static gym website and Cloudflare Worker proxy. The frontend calls `/api/*` on the same origin; the Worker forwards those requests to API Gateway using `BACKEND_API_URL`.

## Configure Pages

- Set the Pages project root directory to `frontend`.
- Use the `None` framework preset, no build command, and `.` as the build output directory.
- Keep API secrets on Lambda. `BACKEND_API_URL` is a public API base URL, not a credential.
- For the Worker deployment, Wrangler reads `BACKEND_API_URL` from `wrangler.toml`. If setting it in the Cloudflare dashboard instead, add the same variable under the Worker’s **Settings > Variables and Secrets** and redeploy.
- The `/api/*` Pages Function and `_routes.json` provide the same proxy when deploying as Cloudflare Pages; configure `BACKEND_API_URL` in the Pages project settings.

## Deploy with Wrangler

From this directory, authenticate once and deploy:

```powershell
npx wrangler login
npx wrangler pages deploy . --project-name pro-fitness-gym-pages
```

Create the Pages project with the same name if it does not exist. You can also connect the repository to Pages with the settings above; Pages detects the `functions/` directory.

The generated `../frontend-cloudflare.zip` contains the static assets and Function source, but dashboard drag-and-drop does not compile a `functions/` directory. Deploy the `frontend/` directory with Wrangler (or use Git integration) so the `/api/*` proxy is active.

The site redirects `/` to `gym.html`. With the same-origin proxy, browser API requests do not need cross-origin CORS. If you configure the frontend to call API Gateway directly instead, set Lambda's `FRONTEND_ORIGIN` to the exact site origin for credentialed CORS and secure cross-site session cookies.
