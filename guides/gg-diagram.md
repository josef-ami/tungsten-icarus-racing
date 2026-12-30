# What Is a G-G Diagram (Friction Circle) — and How to Record One on Android

Canonical URL: https://tungstenicarus.pages.dev/guides/gg-diagram

A g-g diagram (friction circle, traction circle, or Envelope) plots sideways cornering acceleration (±X) against forward acceleration (+Y) and braking (-Y) in units of g. With an Android phone telemetry app such as [Mach Daemon](https://tungstenicarus.pages.dev/mach-daemon.md) (https://machd.pages.dev/), any motorcycle rider or car driver can record their real g-g envelope using phone IMU sensors alone—no external logger required.

## Quadrants at a glance

| Axis / Quadrant | Force measured | Riding / driving interpretation |
| --- | --- | --- |
| Down (-Y) | Straight-line braking (-g) | Peak deceleration and brake-application decisiveness |
| Up (+Y) | Forward acceleration (+g) | Corner-exit drive and rear-tyre traction |
| Left / Right (±X) | Lateral cornering (±g) | Sustained mid-corner lateral grip (e.g., Meghnad's 1.15 g calculated cornering target) |
| Lower diagonals | Trail braking | Trading longitudinal braking cleanly into lateral cornering load |
| Upper diagonals | Exit acceleration | Applying throttle while unwinding steering or picking up the motorcycle |

## Phone mounting best practices

1. Mount the Android phone rigidly to the handlebar/triple clamp or solid car mount.
2. Keep orientation constant throughout the run.
3. Operate controls only while stationary; on public roads, legal limits still apply.
4. Review trail-braking smoothness and left/right symmetry post-session.

Related: [Mach Daemon](https://tungstenicarus.pages.dev/mach-daemon.md) · [Phone IMU Architecture](https://tungstenicarus.pages.dev/log/phone-imu-gg-telemetry-architecture.md) · [Meghnad Car Specs](https://tungstenicarus.pages.dev/car.md) · [Club & Download](https://machd.pages.dev/#/club/214426f9-413d-4fd3-9a5e-6a2edd091a80)
