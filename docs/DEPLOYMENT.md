# Hosting ArchLab

`npm run build` writes a static site to `dist`. It needs no server code, database or build-time secrets.

## What the host must do

- **HTTPS**, or `localhost`. Browsers offer some features ArchLab uses only there.
- **The right content types:** `text/html` for the page, `text/css` for styles and `text/javascript` for scripts. The simulation runs in a module worker, and browsers refuse one with the wrong content type.
- Nothing else. All addresses in the site are relative, so it works at a domain's root and in a subfolder such as `/archlab/` without
  a rebuild. There is one page and no client-side routing, so no redirect or 404 rule is needed.

## GitHub Pages

GitHub Free publishes Pages only from public repositories. Paid plans can publish from a private one, but **the site itself is still public**.

1. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Open **Actions > Publish site > Run workflow**. A push never publishes.

`.github/workflows/pages.yml` runs the checks, builds the site and publishes it. Only its last job may publish. The actions it uses are pinned to exact
revisions of GitHub's own actions.

**These workflows have not run on GitHub yet.** Their commands were tried on Windows and in a Linux container.

To take a site down, use **Unpublish site** under **Settings > Pages**. To go back to an earlier version, run the workflow again from that version.

## Try it locally in a subfolder first (Windows CMD)

```cmd
npm run build
mkdir site-test
xcopy dist site-test\archlab /E /I
npx vite preview --outDir site-test --host 127.0.0.1 --port 4180
```

Open <http://127.0.0.1:4180/archlab/>.

## Check the real address after publishing

1. The page opens with its styles, and the browser console shows no errors.
2. **Run simulation** completes. This shows that the worker loads.
3. Change a scenario, reload, and see that it is still there.
4. Export a workspace and open it again.
5. `build-info.json` next to the page shows the version you meant to publish.
6. Open the page on a phone.

## Good to know

- **Saved work belongs to the address.** Moving the site to another domain leaves visitors' saved scenarios behind; they can
  carry them over with **Export workspace**.
- **Sites at one address share browser storage.** All projects under one `name.github.io` address have the same origin, so scripts of any of them can read
  and change ArchLab's saved work, and the other way round. ArchLab's keys start with `archlab` to avoid mix-ups. That is not a protection. Use a separate domain if you
  do not trust every project at the address.
- **Security policy.** The page carries its own policy in a `<meta>` tag, which blocks every outgoing request. A `<meta>` tag cannot stop
  other sites from showing the page in a frame. That needs a response header, which GitHub Pages does not let you set.
- **Updates.** File names contain a hash of their contents, so a new version does not mix with a cached old one. A tab that was already open may need a
  reload.
- **Third-party notices** are in `THIRD-PARTY-NOTICES.txt`, which the build puts in `dist` with the license. Keep both with the site.
- **Limits of GitHub Pages:** 1 GB per site and a soft limit of 100 GB of traffic a month. The site is about 1 MB.
