# Bundled CDN libraries

Lumiverse's `spindle.cors()` refuses JavaScript downloads (2026-10-15), so the
libraries cards load from public CDNs are shipped with Vishrun instead and
served to widget sandboxes by the backend. Files are unmodified upstream builds
stored with a `.txt` extension so they bundle as text.

| File | Package | Version | License |
|---|---|---|---|
| tailwind-browser-4.1.18.js.txt | @tailwindcss/browser (dist/index.global.js) | 4.1.18 | MIT |
| react-18.3.1.min.js.txt | react (umd/react.production.min.js) | 18.3.1 | MIT |
| react-dom-18.3.1.min.js.txt | react-dom (umd/react-dom.production.min.js) | 18.3.1 | MIT |
| react-17.0.2.min.js.txt | react (umd/react.production.min.js) | 17.0.2 | MIT |
| react-dom-17.0.2.min.js.txt | react-dom (umd/react-dom.production.min.js) | 17.0.2 | MIT |
| arco-web-react-2.66.18.min.js.txt | @arco-design/web-react (dist/arco.min.js) | 2.66.18 | MIT |
| zod-3.25.76-v4.min.js.txt | zod (`zod/v4` bundled as an IIFE setting `z`, for preset scripts) | 3.25.76 | MIT |
| babel-standalone-7.26.10.min.js.txt | @babel/standalone (babel.min.js) | 7.26.10 | MIT |
| vue-3.5.13.global.prod.js.txt | vue (dist/vue.global.prod.js) | 3.5.13 | MIT |
| vue-router-4.6.4.global.prod.js.txt | vue-router (dist/vue-router.global.prod.js) | 4.6.4 | MIT |
| html2canvas-1.4.1.min.js.txt | html2canvas (dist/html2canvas.min.js) | 1.4.1 | MIT |
| gsap-3.15.0.min.js.txt | gsap (dist/gsap.min.js) | 3.15.0 | GSAP Standard "no charge" license |
| pinia-3.0.4.iife.prod.js.txt | pinia (dist/pinia.iife.prod.js) | 3.0.4 | MIT |
| async-wait-until-2.0.31.iife.js.txt | async-wait-until (dist/iife.js) | 2.0.31 | MIT |
| marked-15.0.12.min.js.txt | marked (marked.min.js) | 15.0.12 | MIT |
| emoji-picker-element-1.26.3.bundle.js.txt | emoji-picker-element + emoji-picker-element-data (en/emojibase) | 1.26.3 / 1.7.0 | Apache-2.0 |

gsap, pinia, async-wait-until: cards import these as ES modules (`/+esm` on
jsDelivr); the global builds answer those URLs (see core/esm-imports.ts).

Tailwind: cdn.tailwindcss.com serves the v3 Play CDN, which is not published to
npm; the official v4 browser build is used instead.

emoji-picker-element: index.js and its imports are bundled into one ES module with
esbuild, together with the English emoji data. The bundle wraps `fetch` so the
picker's request for that data is answered in-frame (sandbox connect-src is none).
