# G-G Diagram (Friction Circle) — Android Telemetry Guide

Canonical URL: https://tungstenicarus.com/guides/gg-diagram

A g-g diagram (friction circle / Envelope) plots lateral cornering (±X) against longitudinal acceleration (+Y) and braking (-Y) in g. [Mach Daemon](https://tungstenicarus.com/mach-daemon.md) (https://machd.pages.dev/) logs it on any motorcycle or car using Android phone IMU sensors alone — zero external hardware.

## Four quadrants

| Axis / Quadrant | Force | What it exposes |
| --- | --- | --- |
| Down (-Y) | Braking (-g) | Peak deceleration — decisive hit vs lazy bleed |
| Up (+Y) | Acceleration (+g) | Corner-exit drive limited by torque and rear-tyre grip |
| Left / Right (±X) | Lateral cornering (±g) | Sustained mid-corner grip (Meghnad target: 1.15 g calculated) |
| Lower diagonals | Trail braking | Trading braking cleanly into corner load toward apex |
| Upper diagonals | Corner exit | Feeding throttle while unwinding lock or standing the bike up |

## Mounting rules

1. Clamp phone rigidly to handlebar, triple clamp, or solid car mount.
2. Lock orientation for the whole run.
3. Operate stationary only; road limits still apply.
4. Audit trail-braking continuity and left/right symmetry over single spikes.

Links: [Mach Daemon](https://tungstenicarus.com/mach-daemon.md) · [Phone IMU Architecture](https://tungstenicarus.com/log/phone-imu-gg-telemetry-architecture.md) · [Meghnad Specs](https://tungstenicarus.com/car.md) · [Club & Download](https://machd.pages.dev/#/club/214426f9-413d-4fd3-9a5e-6a2edd091a80)
