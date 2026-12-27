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
The part turns gold and the percentage goes up by itself. Keep every quote mark and comma.

States: `designed`, `built`, `open` (not chosen yet), `none` (the car has none, so it is not counted).

**Open the club:** in `data/club.json` change `"soon"` to `"open"`, and fill in `joinLink` and `clubId`.
The distance then counts by itself. `lastKm` is what shows if the server can't be reached: set it to a real number now and then.

## See it on a computer
Run `python3 -m http.server` in this folder and open http://localhost:8000.

`tools/draw_car.py` redraws the car if the frame design changes, and `tools/top_shadow.py` its shadow.
