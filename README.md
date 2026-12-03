# Weekly Running Planner

Plan a week on a printable sheet. Create lists, mark individual days, group subtasks, and track notes, habits, and deferred tasks. On phones the sheet becomes a stack of task cards. Tap **Planner tools** for filters, week settings, backups, and printing.

Lists save in the current browser. To move an existing planner to another device or URL, export a JSON backup from the old planner and import it in the new one. After the first online visit finishes caching, the published planner can reopen offline.

## GitHub Pages

Push this repository to the main branch. Under Settings → Pages → Build and deployment, choose **GitHub Actions**. Run **Publish planner** from Actions or push another commit. The workflow publishes the static app and assigns its offline cache a new version for each revision.

## Run locally

Run `python3 -m http.server 3000` in this directory and open http://localhost:3000/.

## Account sync

The **Account** button creates a private account from the current device’s planner. Save its 64-character key in a password manager, then sign in on the other device using that key. It is the account credential and has no email recovery. Signing into an existing account opens its planner and preserves the signed-out planner separately. Sign out on shared devices.

The service synchronizes the complete saved planner, including lists, rows, week settings, notes, day marks and history. Undo stacks, open dialogs and temporary filters belong to each session. Online edits upload after a short pause. Open devices check for updates every 12 seconds and when returning to the tab. Offline edits queue locally. Competing versions prompt you to choose one and download the other as an importable backup. Each snapshot can contain up to approximately 1.5 MB of JSON.

### Deploy the account service

From a machine signed in to your Cloudflare account, run the following inside `sync-service`. Replace the example GitHub origin with your Pages origin, without the repository path or a trailing slash.

```sh
npx wrangler@4 login
npx wrangler@4 deploy --var ALLOWED_ORIGIN:https://YOUR-USERNAME.github.io
```

Wrangler provisions a SQLite-backed Durable Object for each account as it is created. The worker only accepts browser requests from the configured origin. Keep its binding and class name stable across deployments to retain existing accounts.

In your GitHub repository settings, open **Secrets and variables → Actions → Variables**. Set the repository variable **PLANNER_SYNC_URL** to the deployed HTTPS worker origin, then rerun **Publish planner**. The URL is public configuration. Account keys stay out of the repository. Verify by creating an account, signing in on a second device, and saving an edit. For local development, configure the worker with the local static server origin and set the local worker URL in `sync-config.js`.

## Username and password sign-in

Deploy the current `sync-service` worker to the same Cloudflare account, worker name, and Durable Object binding as your existing installation. The existing Pages sync URL continues to work. The worker now serves GET/POST `/auth`. A GET from the configured planner origin returns `{"passwords":true}` when the update is active. Existing account keys remain valid. Sign in with your key first to add a username to the same planner. Keep the key as a recovery credential.

## Workspace preferences

The guided tour highlights the live sheet, day marks and task actions. Choose a planning style to set desktop spacing and row shortcuts. Preferences can replay the tour or change spacing, and the stars in Actions customize shortcuts. Export and sync include tour status, spacing and shortcuts.

Use **Preferences → Show task rows only** for a list that grows as you add tasks. The setting travels with your backup and account. Switch it off to return to the full sheet. Choose a week in the sheet header, or use **Specific week** to pick a calendar start date. Planner Tools groups list management, marks and filters, history and backups, and sheet commands. The optional tour demonstrates these controls and provides a temporary practice task.
