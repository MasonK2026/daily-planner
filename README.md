# Weekly Running Planner

Plan a week on a printable sheet. Create lists, mark individual days, group subtasks, and track notes, habits, and deferred tasks. On phones the sheet becomes a stack of task cards. Tap **Planner tools** for filters, week settings, backups, and printing.

Lists save in the current browser. To move an existing planner to another device or URL, export a JSON backup from the old planner and import it in the new one. After the first online visit finishes caching, the published planner can reopen offline.

## GitHub Pages

Push this repository to the main branch. Under Settings → Pages → Build and deployment, choose **GitHub Actions**. Run **Publish planner** from Actions or push another commit. The workflow publishes the static app and assigns its offline cache a new version for each revision.

## Run locally

Run `python3 -m http.server 3000` in this directory and open http://localhost:3000/.
