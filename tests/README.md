# Browser tests

No packages needed. Start a local server in the repo root first:

    python3 -m http.server 8123 --bind 127.0.0.1

Then run:

    node tests/club.mjs /tmp/tir-shots 9401
    node tests/parts-and-log.mjs /tmp/tir-shots 9402
    node tests/site-checks.mjs /tmp/tir-shots 9403
    node tests/sizes.mjs /tmp/tir-shots 9404

`tests/club.mjs` is kept unchanged from `main` to guarantee `distance()` and the club counter stay intact.
