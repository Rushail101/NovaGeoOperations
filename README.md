# Nova Geo plant app

Operations for two ball mills: shift entry, numbered jumbo bags, trucks with their papers, orders, lab, labour, mill stops and spare parts.

## Switching from the old operations app

1. On every phone or computer that uses the old app, open it with a signal and check nothing is waiting to be sent.
2. Supabase, **operations** project > SQL Editor: run `setup.sql`, then `transfer.sql`. The second one ends with a table of what was found and
   copied. It only reads the old tables, and can be run again to pick up entries made since (except shifts and quartz, once there are any).
3. Deploy this code to the same site. The build settings and the two environment variables stay the same.
4. Sign in with the same username and PIN as before. Old bags keep the number written on them. Old papers open from the old storage.

The old tables and the `photos` storage must stay in the project. The old code is in this repository's history, before the commit
"Replace the operations app".

## Setting it up fresh

1. Supabase > new project > SQL Editor > run `setup.sql`.
2. Render > New > Static Site > this repository. Build command `npm install && npm run build`, publish directory `dist`. Environment variables:
   `VITE_SUPABASE_URL` (project URL) and `VITE_SUPABASE_ANON_KEY` (publishable or anon key, never the secret or service_role key).
3. Supabase > Authentication > URL Configuration: Site URL and Redirect URLs = the address of the site, or the emailed links open the wrong page.
4. Open the app and choose Create account at once. **The first account becomes the admin.** Everyone after that waits for approval under Logins.

## First entries, in this order

1. Plant setup: operators, mesh sizes, opening quartz in the yard and the morning it was counted.
2. Stock > Empty bags: count them and enter as received.
3. Orders that are open now.
4. Shift: for each mill, type the number on the first bag once. After that it counts on by itself.

## Good to know

- Bag numbers look like `26/12/26 NG(1) 10`: date, mill, running number. Whether they restart is a setting (never, daily, monthly, yearly).
- Production is entered by shift, or once for the whole day. One mill cannot have both on the same date. Type each weight, or just the
  number of jumbos and their usual weight.
- Invoice weights (Trucks): the weight on the supplier's invoice against the weighbridge, per truck, invoice and supplier. Red from 0.5% short.
- Finance app: Plant setup > Make a connection code, then paste it in the finance app under Plant Link. The code opens one database function
  (`ng_link_sync`) that gives truck weights and monthly tonnes and takes supplier and customer names. Disconnect or a new code cuts the old one.
- Ball mills: mark a mill down with the reason (lining change, maintenance, power cut...) and running when it starts. The same stop typed in the
  shift entry too is counted once. Spare parts are under Stock, with purchase dates, use and where they are kept.
- Pack bags: one bag at a time while it is filled (`ng_pack_bag`). The shift or day entry made later adds the hours and quartz fed to the same bags.
- Without internet: the app opens from the device (`public/sw.js`), shows the plant as it was last loaded and keeps daily entries (shifts and bags,
  trucks and their papers, stock, parts, lab, orders, stops) on the device (`src/offline.js`). They are sent in order when the connection is back.
  Every entry has its own number (`ng_sync`, table `ng_done`), so one that is sent twice is saved once. One the database refuses stays in the
  waiting list with the reason. Corrections, deletions, pay and logins need internet. The first sign-in on a device needs it too.
- Android app: `android/` shows the hosted app and adds the camera, downloads, printing and the Back button (`window.NovaApp`). It updates by itself
  with every deploy; build a new APK (`android/build.sh`) only when something in `android/` changes, and sign it with the same key.
- Reports: trucks in and out, production, stock, orders, lab, mill stops, spare parts and labour, for a month, quarter or financial year (April to
  March), with a filter for the supplier, customer, mill, mesh size or part. They download for Excel (CSV) or print to PDF. "Get report" on each
  page opens the same reports for that page, with a detailed list on its own. Supervisors do not get Labour.
- Labour: every person or crew is paid per tonne or by monthly salary, from a date. A change keeps earlier months as they were. Operating is
  counted on powder filled, breaking on quartz broken, a salary by calendar days.
- **After updating the code**, run the files in `updates/` you have not run yet, oldest first, or `setup.sql` again, in Supabase. It adds what is new and keeps the data. Never re-run `transfer.sql` once
  the new app is in use: it would bring back old records deleted since.
- Supervisor: enters production, trucks, stock, orders and lab results, sees no rates or salaries, and corrects only what was saved the same day.
  Logins (admins only) adds, changes and removes usernames and PINs, and shows the PINs an admin has set. The function `ng_add_login` writes them
  to the database directly, because Supabase refuses to sign up addresses like `name@ops.local`. PINs are readable by admins of this app and by whoever can open the Supabase project.
- Access: Admin, Supervisor, Can enter data, Can only look, Blocked. The database itself enforces this, not only the screens.
- Undo works for your own last save, for up to 15 minutes, if nobody changed the same record since. Plant setup lists recent changes.
- Papers are private. Photos are shrunk before upload; PDFs go up as they are, up to 15 MB. Links to them expire after an hour.
- It needs a connection to save. If the signal drops, nothing is lost from the form: press save again.
- **Backups:** Supabase's free plan does not include automatic backups. Use a paid plan, or export the data regularly.

## For developers

Logins without an @ are usernames; they are stored as `name@ops.local`, so they cannot receive a forgot-password email.

`src/main.js` screens and actions, `src/api.js` Supabase and files, `src/style.css`, `setup.sql` tables, rules and functions.
All writes go through the `ng_` functions; the app cannot write to tables directly.
`npm test` runs the database and transfer checks on an in-memory Postgres (`tools/old` holds the old app's scripts for that). `node tools/fake-supabase.mjs` starts a local stand-in on port 9999 to try the app without Supabase.
