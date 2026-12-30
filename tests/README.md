# Browser tests

No packages needed. Start a local server in the repo root first:

    node scripts/serve.mjs 8123

Then run:

    node tests/club.mjs /tmp/tir-shots 9401
    node tests/parts-and-log.mjs /tmp/tir-shots 9402
    node tests/site-checks.mjs /tmp/tir-shots 9403
    node tests/sizes.mjs /tmp/tir-shots 9404
    node tests/seo-geo.mjs /tmp/tir-shots 9405
    node tests/why-us.mjs /tmp/tir-shots 9406
    node tests/crew-icon-speed.mjs /tmp/tir-shots 9407
    node tests/film-drag.mjs /tmp/tir-shots 9408

`tests/club.mjs` is kept unchanged from `main` to guarantee `distance()` and the club counter stay intact.
