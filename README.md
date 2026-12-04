# domino

Plan a week on a printable sheet. Create lists, mark individual days, group subtasks, and track notes, habits, and deferred tasks. On phones the sheet becomes a stack of task cards. Open the collapsible **Planner tools** sidebar for filters, backups, and printing. The date picker is in the sheet header.

Lists save in the current browser. To move an existing planner to another device or URL, export a JSON backup from the old planner and import it in the new one. After the first online visit finishes caching, the published planner can reopen offline.

## GitHub Pages

Push this repository to the main branch. Under Settings → Pages → Build and deployment, choose **GitHub Actions**. Run **Publish planner** from Actions or push another commit. The workflow publishes the static app and assigns its offline cache a new version for each revision.

## Run locally

Run `python3 -m http.server 3000` in this directory and open http://localhost:3000/.

## Account sync

Under **Profile → Sign-in & sync → Use an account key**, **Create account** creates a private account from the current device’s planner. Save its 64-character key in a password manager, then sign in on the other device using that key. It is the account credential and has no email recovery. Signing into an existing account opens its planner and preserves the signed-out planner separately. Sign out on shared devices.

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

The guided tour highlights the live sheet, day marks and task actions. Choose a planning style to set desktop spacing and row shortcuts. Settings can replay the tour or change spacing, and the stars in Actions customize shortcuts. Export and sync include tour status, spacing and shortcuts.

Use **Settings → Planner → Show task rows only** for a list that grows as you add tasks. The setting travels with your backup and account. Switch it off to return to the full sheet. Choose a week in the sheet header, or use **Specific week** to pick a calendar start date. Planner Tools groups list management, marks and filters, history and backups, and sheet commands. The optional tour demonstrates these controls and provides a temporary practice task.

## domino deployment

GitHub Pages serves the offline planner. **Settings** controls mode, accent, font, sounds, motion, rank display, planner layout, and the profile. Each distinct named task completed while gamification is enabled earns 5 XP. Every 50 XP unlocks another material rank through Mythic. Changing a task back and forth doesn't mint additional awards. Edit `about.js` to provide the creator name, image URL, bio, email, Cash App and Ko-fi links.

### Activate collaboration on the existing Worker

Deploy this revision to the **existing** Cloudflare account and Worker. Keep the existing ACCOUNTS binding and migration history. Migration v2 adds the COMMUNITY SQLite Durable Object. The Pages sync URL stays the same.

```sh
git pull --ff-only
cd sync-service
npx wrangler@4 login
npx wrangler@4 deploy --var ALLOWED_ORIGIN:https://masonk2026.github.io
```

Signed-in users publish a profile link from **Settings → Profile**. Opening the link allows another signed-in user to send a friend request. Accept it in **Messages → Friends**. Use **Share list** above the planner to invite a friend. They can accept from the list panel or the invitation in their DM. Shared edits and presence use a WebSocket backed by membership checks and short-lived connection tickets. List edits use revision checks and a three-way merge. Independent fields merge, and the most recently accepted edit takes priority for simultaneous edits to the same field. Public profile links expose the published card only. Account keys are private credentials.

Open **Profile** for your card, friends and conversations. Select a friend to open a DM in the right-hand messenger. **New chat** starts a DM with one friend or a named group with two or more friends. List, group and direct conversations support replies, HTTPS GIF links, emoji reactions, typing indicators and read receipts.

The owner chooses **Sheet** or **Task list** and the row spacing for each shared list. Collaborators can add, complete and remove tasks in either view. The task list grows and shrinks on each connected device as edits arrive.

### Shared habits

Open **Shared habits → New habit** in the sidebar, or **Messages → Habits** on a phone. Name a new habit or link a habit row from your current planner, choose a friend and send the invitation. Your friend can accept or decline from the same panel. Existing shared habits keep their check-ins.

- **Practice together** gives each person a separate row in the seven-day history. Check in or undo today's check-in from the card. Completing a linked planner habit also checks you in.
- **Send progress reports** keeps individual check-ins with the owner and sends daily or weekly totals to the partner in a DM. Reports cover completed UTC calendar days. The owner can change the frequency under **Manage habit**.
- Either participant can end an active shared habit. The original planner task stays on the sheet.

The updated Worker advertises `habitsVersion: 2`, `groups: true` and `ownerViews: true` at `/capabilities`. Pages and the Worker deploy separately. Settings, tour status and personal profiles travel in planner backups. The Worker stores conversations, shared habits and membership.

### Printing

Open **Planner tools → Sheet → Print** to print the active list or every list. Domino uses a light paper layout in every theme, expands subtasks, respects task-only view and starts each list on a fresh page. Browser printing uses the same paper layout.

### Optional phone sign-in

The app offers phone sign-in first and username/password or existing account keys as alternatives. SMS requires a separate Firebase Authentication / Google Identity Platform project. The deployed Worker returns only public web configuration to the client. It verifies the phone sign-in token against that configured project before opening the associated planner. A phone login creates its own identity on first use.

1. Create or select a Firebase project, register a web app and enable the **Phone** sign-in provider. Add your exact GitHub Pages hostname (for example `masonk2026.github.io`) under authorized domains. Allow only the SMS destination regions you need. For development use Firebase's fictional test numbers and codes.
2. Review pricing before enabling Google billing. Identity Platform lists the first ten SMS/day as unbilled. Firebase requires billing to send real SMS. Additional texts have destination-specific prices. There is no unlimited-free SMS assumption in domino. See [pricing](https://cloud.google.com/identity-platform/pricing) and [phone auth limits](https://firebase.google.com/docs/auth/limits).
3. From the deployed worker directory set the Firebase web API key and project ID using Wrangler's prompts. Both values are web-client configuration; do not enter a service-account private key.

```sh
npx wrangler@4 secret put FIREBASE_API_KEY
npx wrangler@4 secret put FIREBASE_PROJECT_ID
```

The enabled flow shows reCAPTCHA before sending a text. To use SMS at no cost with certainty during testing, use the configured Firebase fictional numbers. If production must have a hard zero-cost guarantee, leave production SMS disabled until the provider confirms a hard cap for your account. Use the username sign-in path in the meantime.
