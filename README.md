# Park clock

A phone app that shows a parking cashier, at a glance, what a ticket costs right now.
Plain HTML, CSS and JavaScript. No build step, no server, no account. Works offline.

## Install on your phone

- **iPhone:** open the link in Safari → Share → Add to Home Screen.
- **Android:** open the link in Chrome → menu (⋮) → Install app.

## Tests

```
node tests.js
```

## Publishing an update

Change `CACHE` in `sw.js` (for example `parkclock-v3`) and push. Phones get the new version the next time the app is opened.

Font: Inter Tight, SIL Open Font License (see `fonts/OFL.txt`).
