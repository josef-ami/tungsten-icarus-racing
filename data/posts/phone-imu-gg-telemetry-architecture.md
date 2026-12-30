slug: phone-imu-gg-telemetry-architecture
title: Phone IMU G-G Telemetry Architecture — Mach Daemon
h1: Phone-only g-g race telemetry architecture
description: How Mach Daemon records braking, cornering, and acceleration g-g diagrams on Android using phone sensors alone, with private runs and distance clubs.
datePublished: 2026-12-30
dateModified: 2026-12-30
author: sholok
ogImage: /img/share-mach-daemon.jpg
ogAlt: Mach Daemon g-g envelope telemetry plot showing braking, cornering, and acceleration forces
bluf: Mach Daemon is an Android race telemetry app engineered by Tungsten Icarus Racing (web hub at machd.pages.dev) that records braking, cornering, and acceleration g-g diagrams on any motorcycle or car using only smartphone IMU sensors, keeping individual rides private by default alongside a separate distance-only club.

## Recording a friction circle without external hardware

Dedicated motorsport data loggers combine external accelerometers, GPS receivers, wiring looms, and desktop analysis suites. While accurate, that barrier keeps most everyday track-day riders, kart drivers, and student teams from ever inspecting their braking and cornering traces.

Mach Daemon uses the inertial sensors already inside an Android phone to capture two horizontal axes—lateral cornering acceleration (`latG`) and longitudinal braking/acceleration (`lonG`)—forming the classic g-g diagram (which Mach Daemon calls the **Envelope**).

## Signal shaping and trace structure

Smartphone accelerometers sit on vibrating handlebars, tanks, or dashboards, so raw sensor output contains high-frequency engine and road chatter. To turn raw samples into a readable driving record:

| Pipeline stage | Design approach | Engineering reason |
| --- | --- | --- |
| Sampling cadence | 20 to 25 points per second | Captures braking transients and mid-corner transitions cleanly without bloated logs |
| Light smoothing | ~0.3 second window | Rejects chassis buzz and engine vibration while preserving genuine braking and cornering peaks |
| Compact representation | Rounded `0.01 g` `[latG, lonG]` pairs | Keeps a 25 to 40 second highlight trace under 15 KB with zero location or identity metadata embedded |
| Privacy boundary | Runs start private; user opts into vehicle-class leaderboards | Prevents accidental sharing of home routes, timestamps, or personal travel patterns |
| Distance club separation | Club tracks total kilometres only (4,620 km Dhaka to Tokoname, Aichi, Japan) | Keeps community distance milestones completely separate from competitive leaderboards |

## Rigid mounting still governs sensor accuracy

No filter can fix a phone sliding across a passenger seat or bouncing inside a loose tank bag. Whether you mount an Android phone on a motorcycle triple clamp/handlebar or inside a car cabin, rigid mechanical coupling to the vehicle frame—and keeping orientation consistent during a run—is what separates a crisp traction boundary from noisy scatter.

## Planned integration with Meghnad

Mach Daemon is built as a standalone app for any rider or driver today, and it is also the telemetry foundation we plan to run on [Meghnad](/car) once track testing begins in Dhaka. Individual recorded test runs will link directly inside our public [Build Log](/log).

Learn how to interpret your own trace in our [G-G Diagram Guide](/guides/gg-diagram), inspect app capabilities on [Mach Daemon](/mach-daemon), or join the Road-to-Japan distance club at [machd.pages.dev](https://machd.pages.dev/#/club/214426f9-413d-4fd3-9a5e-6a2edd091a80).
