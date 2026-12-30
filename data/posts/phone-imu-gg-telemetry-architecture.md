slug: phone-imu-gg-telemetry-architecture
title: Phone IMU G-G Telemetry Architecture — Mach Daemon
h1: Phone-only g-g race telemetry architecture
description: How Mach Daemon turns Android phone IMU sensors into a motorsport g-g friction circle — zero external hardware, private by default.
datePublished: 2026-12-30
dateModified: 2026-12-30
author: sholok
ogImage: /img/share-mach-daemon.jpg
ogAlt: Mach Daemon g-g envelope telemetry plot showing braking, cornering, and acceleration forces
bluf: Mach Daemon (machd.pages.dev) turns Android phone IMU sensors into a motorsport g-g friction circle on any bike or car — zero external hardware, private by default, alongside a separate distance-only club.

## Zero-hardware friction circle

Dedicated loggers demand external accelerometers, GPS modules, wiring looms, and desktop suites — locking out everyday track riders, karters, and student teams.

Mach Daemon taps Android inertial sensors to log lateral cornering (`latG`) against longitudinal braking/acceleration (`lonG`), plotting the g-g friction circle (**Envelope**).

## Signal & privacy pipeline

Handlebars, tanks, and dashboards vibrate hard, burying real corner load in engine/road chatter.

| Stage | Design | Rationale |
| --- | --- | --- |
| Sample rate | 20–25 points/sec | Captures braking transients & corner transitions cleanly |
| Smoothing | ~0.3 s window | Strips engine/chassis buzz while preserving real g peaks |
| Trace format | `0.01 g` `[latG, lonG]` pairs | 25–40 s trace under 15 KB; zero location or ID metadata |
| Privacy | Private by default; opt-in class leaderboards | Zero accidental route, timestamp, or habit leaks |
| Distance club | 4,620 km Dhaka–Tokoname, Aichi, Japan (km only) | Fully decoupled from competitive leaderboards |

## Rigid mount beats software filtering

No filter fixes a phone sliding on a seat or bouncing in a tank bag. Rigid mounting to a triple clamp, handlebar, or cabin chassis — orientation locked — separates clean traction data from scatter.

## Meghnad integration

Standalone for riders today, Mach Daemon is planned for [Meghnad](/car) Dhaka track testing, with live runs linked in the [Build Log](/log).

[G-G Guide](/guides/gg-diagram) · [Mach Daemon](/mach-daemon) · [Join Club](https://machd.pages.dev/#/club/214426f9-413d-4fd3-9a5e-6a2edd091a80).
