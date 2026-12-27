# Tungsten Icarus Racing website

Plain HTML, CSS and JavaScript. Nothing to install or build.

## Change it from a phone
Open the file on github.com, tap the pencil, edit, then tap **Commit changes**. The site updates in a minute or two.

**Add a log entry:** open `data/log.md` and put this at the top. One line of words. The photo line is optional.

    ## 2027-01-15
    First tube cut.
    ![The first cut tube on the bench](photos/first-cut.jpg)

Upload the photo to the `photos` folder first (**Add file > Upload files**). Make it under 300 KB.

When the car drives, add its Mach Daemon run on a line of its own. It shows as "See the run":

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

## See it on a computer
Run `python3 -m http.server` in this folder and open http://localhost:8000.
