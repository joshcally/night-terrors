# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

See **[AGENTS.md](./AGENTS.md)** for project structure, build/dev/validation commands, coding style, and contribution guidelines.

## Key thing to know

The entire game lives in `src/main.ts` (~2300 lines) — a single `HorrorFpsGame` class with its `requestAnimationFrame` loop, plus a self-contained `AudioSystem`. There is no module split; treat this file as the whole app.
