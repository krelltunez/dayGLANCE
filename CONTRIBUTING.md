# Contributing to dayGLANCE

Thanks for your interest in contributing! Whether you're fixing a typo, squashing a bug, or building a new feature, you're welcome here. This guide will get you up and running.

---

## Table of Contents

- [Running the app locally](#running-the-app-locally)
- [Running tests](#running-tests)
- [Regenerating screenshots](#regenerating-screenshots)
- [Project structure](#project-structure)
- [Making a pull request](#making-a-pull-request)
- [Reporting security issues](#reporting-security-issues)
- [Reporting bugs](#reporting-bugs)
- [Requesting features](#requesting-features)
- [License](#license)

---

## Running the app locally

**Prerequisites:** Node.js 18+ and npm.

```bash
git clone https://github.com/krelltunez/dayGLANCE.git
cd dayGLANCE
npm install
npm run dev
```

The app will be available at `http://localhost:5173`. It hot-reloads on save.

Other useful commands:

| Command | What it does |
|---|---|
| `npm run build` | Production web build |
| `npm run preview` | Preview the production build locally |
| `npm run build:android` | Build the web bundle for the Android app |

### Android app

The Android app is a WebView shell that loads the bundled web app. To build and install it on a connected device:

```bash
./build-and-install.sh
```

**Prerequisites for Android:**
- Android Studio or the Android SDK command-line tools
- A `keystore.properties` file (copy from `keystore.properties.example` and fill in your signing details)
- Min SDK 26 (Android 8.0), target SDK 35

The web bundle is copied into `dayglance-android/app/src/main/assets/web/` as part of the build.

---

## Running tests

```bash
npm run test
```

Tests run with [Vitest](https://vitest.dev/). Test files live next to the source files they cover and use the `.test.js` suffix (e.g. `mergeSync.test.js`).

When adding new logic, please add a test file alongside it if the logic is non-trivial (data transformations, sync/merge behaviour, etc.). UI-heavy code doesn't need to be tested exhaustively.

---

## Regenerating screenshots

The images in `screenshots/` (used by `README.md`) and the store listings' images in `screenshots/app-store/` and `screenshots/play/` are generated from the running app rather than captured by hand, so they stay consistent as the UI evolves. Two scripts drive a headless Chromium (via [Playwright](https://playwright.dev/)) against the dev server, seed realistic demo data, and capture each view:

| Script | Output |
|---|---|
| `scripts/gen-readme-screenshots.mjs` | `screenshots/*.png` (the images `README.md` references) |
| `scripts/store-screenshots.mjs` | `screenshots/store-renders/{en,ja}/*.png`, framed by `scripts/frame-store-screenshots.py` (`screenshots/README.md`) |

To run them:

```bash
npm i -D playwright          # not a runtime dependency, install on demand
npx playwright install chromium
npm run dev                  # in one terminal (serves on :5173 or :5174)
node scripts/gen-readme-screenshots.mjs
STORE_LANG=en node scripts/store-screenshots.mjs   # or ja; see screenshots/README.md
```

How they work, briefly:

- **Seeding:** each run evaluates `scripts/seed-demo-data.js` (or its Japanese counterpart) inside the page to write demo tasks, goals, routines, and habits into `localStorage`, then reloads so the app boots with that state.
- **Frozen clock:** the browser clock is pinned to a fixed weekday mid-morning, so the day reads as in progress (one live task plus upcoming ones) instead of overdue, and so runs are deterministic.
- **Device sizing:** the viewport and device scale factor select the phone, tablet, or desktop layout; the app's own responsive breakpoints do the rest.

Notes:

- The dev server must be running first. Set `DAYGLANCE_URL` if it is not on the default port.
- A few views cannot be produced headlessly and are captured on a real device when needed: an Android home screen widget lives in the OS launcher, and the Obsidian inline note needs a live vault (the File System Access API).

---

## Project structure

```
dayGLANCE/
├── src/
│   ├── App.jsx             # Top-level orchestrator, wires state, hooks, and layout
│   ├── main.jsx            # Entry point
│   ├── ai.js               # AI provider integration (API calls, config)
│   ├── ai-prompts.js       # Prompt templates for all AI features
│   ├── native.js           # Bridge to Android native APIs
│   ├── obsidian.js         # Obsidian vault integration
│   ├── mergeSync.js        # WebDAV sync and three-way merge logic
│   ├── trmnl.js            # TRMNL e-ink display integration
│   ├── versionCheck.js     # Update checking
│   ├── components/         # React UI components (modals, cards, layout, etc.)
│   │   ├── goals/          # Goal-related components
│   │   └── projects/       # Project-related components
│   ├── hooks/              # Custom React hooks (one concern per hook)
│   ├── context/            # React Context definitions
│   │   ├── DayPlannerContext.jsx
│   │   ├── FeaturesContext.jsx
│   │   └── SyncContext.jsx
│   ├── utils/              # Pure utility functions (formatting, task helpers, etc.)
│   ├── constants/          # Static data (default frames, habit presets)
│   ├── config/             # Runtime configuration (feature flags, reviewer access)
│   ├── intents/            # @glance-apps/intents: intent polling, handling, logging
│   └── sync/
│       └── adapter.js      # @glance-apps/sync adapter with dayGLANCE-specific config
├── api/                    # Vercel serverless functions (WebDAV and calendar proxies)
├── public/                 # Static assets (icons, service worker)
├── dayglance-android/      # Android native wrapper (Kotlin/WebView)
│   └── app/src/main/
│       ├── java/com/dayglance/app/
│       │   ├── MainActivity.kt          # WebView shell
│       │   ├── widget/                  # Home screen widget
│       │   └── bridge/                  # Native bridge implementations
│       └── res/layout/widget_*.xml      # Widget layouts
├── vite.config.js          # Web build config
├── vite.config.android.js  # Android-specific build config
└── build-and-install.sh    # Full Android build + install script
```

If you're looking for a specific feature, searching for a UI string or function name is faster than browsing linearly. The hooks in `src/hooks/` are named by concern (e.g. `useTaskActions`, `useHabits`, `useCloudSync`) and are a good starting point when tracing a feature end-to-end.

---

## Making a pull request

1. **Fork the repo** and create a branch from `main`:
   ```bash
   git checkout -b my-fix-or-feature
   ```

2. **Keep changes focused.** One logical change per PR makes review much easier. If you find an unrelated bug while working, open a separate issue or PR for it.

3. **Test your change**: run `npm run test` and make sure nothing is broken. If you're touching the Android widget, build and check it on a real device or emulator if you can.

4. **Write a clear PR description.** Explain *what* changed and *why*, not just what the code does. If it fixes a bug, link the issue.

5. **Don't sweat perfection.** If you're unsure about something, open the PR as a draft and ask. We'd rather see a rough PR than no PR.

### Guidelines

- Follow the existing code style. The project uses standard React/JSX conventions and Tailwind for styling.
- Avoid adding dependencies unless necessary, since the bundle size matters on mobile.
- No em dashes in user-facing copy (UI strings, docs, READMEs). Commit messages and PR descriptions are fine.
- Plain text only in AI prompt responses, with no markdown or emojis (see `ai-prompts.js` for examples).
- Widget layouts use `sp` units for text and `dp` for spacing. Minimum text size is `11sp`.

---

## Reporting security issues

Please do **not** file public issues for security vulnerabilities. Use GitHub's [private vulnerability reporting](https://github.com/krelltunez/dayGLANCE/security/advisories/new) instead, which sends the report directly to maintainers without exposing it publicly. This applies to anything that could compromise user data: sync credential leaks, encryption flaws, XSS, etc.

For non-sensitive bugs, use the public issue tracker as described below.

---

## Reporting bugs

Please [open an issue](https://github.com/krelltunez/dayGLANCE/issues) and include:

- **What you expected** to happen
- **What actually happened** (error message, screenshot, or screen recording if relevant)
- **Steps to reproduce**: the more specific, the better
- **Environment:** browser/OS, or Android version and device if it's an Android-specific issue

If you're not sure whether something is a bug or by design, open an issue anyway and we'll figure it out together.

## Requesting features

Feature requests are welcome. Please [open an issue](https://github.com/krelltunez/dayGLANCE/issues) with a title starting `[Feature]`, and include:

- **What you're trying to do**, and what gets in the way today. The problem matters more than a particular solution, since it may be solved some other way.
- **Where it applies:** desktop, phone, tablet, or a specific view (DAY, WEEK, SCHED, and so on).
- **What you've tried**, if anything, such as a setting that almost does it.

There's no required format; a short description is fine. Please search the existing issues first, and add to one that already covers it rather than opening a second.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
