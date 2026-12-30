# Tungsten Icarus Racing website

Plain HTML, CSS and JavaScript. Nothing to install or build.

## Change it from a phone
Open the file on github.com, tap the pencil, edit, then tap **Commit changes**. The site updates in a minute or two.

**Add a log entry:** open `data/log.md` and put this at the top. One line of words. The photo line is optional.

    ## 2027-01-15
    First tube cut.
    ![The first cut tube on the bench](photos/first-cut.jpg)

Upload the photo to the `photos` folder first (**Add file > Upload files**). Make it under 300 KB.

When the car drives, add its Mach Daemon run on a line of its own. It shows as "See the Run":

    run: https://josef-ami.github.io/mach-daemon-web/#/run/THE-RUN-ID

**Mark a part built:** open `data/parts.json`, find the part, change `"designed"` to `"built"` and rewrite its line.
The part turns gold, lights up in First light, and the percentage and sky move up by themselves. Keep every quote mark and comma.

States: `designed`, `built`, `open` (not chosen yet), `none` (the car has none, so it is not counted).

**Track progress tube by tube (optional):** any part can include `"done"` and `"of"` numbers, for example:

    { "id": "frame", "name": "Frame", "state": "designed", "done": 12, "of": 69, "line": "12 of 69 steel tubes welded." }

- A tube counts once it is **welded in place**.
- The picture lights up that number of tubes in a fixed order — it does **not** show which exact tubes were done.
- The overall percentage averages all parts except those marked `none`, rounds down, and never shows `100%` until every countable part is marked `built`.

**Open the club:** in `data/club.json` fill in `clubId`. The join button appears and the distance
counts by itself. `lastKm` is what shows if the server can't be reached: set it to a real number now and then.

**Swap in another ride for Scene 6A (`data/fire.json`):** `data/fire.json` is a plain JSON list of `[sidewaysG, frontBackG]` pairs rounded to `0.01` g (20 to 25 points a second, 25 to 40 seconds long, lightly smoothed over about 0.3 seconds, under 15 KB). It holds **no** location, speed, date, time, name, vehicle or file name.
To replace it with a real ride exported from Mach Daemon's `recorder` package:
1. Convert the chosen 25–40 second slice to `[[latG, lonG], ...]` and overwrite `data/fire.json`.
2. Update `img/fire-still.svg` to match (used when JavaScript or motion is off).
3. In `index.html`, change the label `Example` inside `#app` to `One real ride.` — only if the data in `data/fire.json` is a real ride.

## SEO, structured data & AI crawler files
- `data/site.json` holds the single canonical origin (`https://tungstenicarus.pages.dev`), team identity, verified press `sameAs` URLs, and contact info. Changing to a custom domain later only requires updating `origin` here and re-running the script. The site deploys from GitHub to Cloudflare Pages using extensionless pretty URLs (`/`, `/car`, `/mach-daemon`, `/back`, `/log`), with `_headers` and `404.html` at the repo root.
- `node scripts/build-seo.mjs` (Node.js built-ins only, zero packages) updates the pre-rendered build log, `car.html` parts table, `<head>` meta/OG/Twitter tags, Schema.org JSON-LD `@graph`, `sitemap.xml`, `robots.txt`, `llms.txt`, `llms-full.txt`, and the five `.md` companion pages.
- `.github/workflows/seo-sync.yml` runs automatically on GitHub whenever `data/log.md`, `data/parts.json`, `data/club.json`, or `data/site.json` is edited on `main` (including from a phone).

## See it on a computer
Run `node scripts/serve.mjs` in this folder and open http://127.0.0.1:8000.
