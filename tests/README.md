# Tests

They open the site in Google Chrome and print PASS or FAIL. Server replies are made up; nothing real is contacted.
From the site folder:

    python3 -m http.server 8123 --bind 127.0.0.1 &
    T=$(mktemp -d)
    node tests/club.mjs $T 9401
    node tests/parts-and-log.mjs $T 9402
    node tests/sizes.mjs $T 9403 360,390,768,1440

The first value is a folder for screenshots, the second a free port. Different ports can run at the same time.
