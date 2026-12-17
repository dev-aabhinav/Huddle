# Credits and licences

## Code

All application code in this repository was written for Huddle and is released under the
[MIT licence](../LICENSE). No code was copied or adapted from other projects.

Third-party libraries are used only as normal package dependencies, under their own licences
(listed in each package's `LICENSE` inside `node_modules`). Main ones: Express, Mongoose, Zod,
Helmet, cors, Socket.IO and its browser client (socket.io-client), React, React Router, react-redux, Vite, Tailwind CSS, Redux Toolkit,
Vitest, Testing Library (including user-event), Mock Service Worker (MSW),
ESLint, Prettier, multer, pino, cookie-parser, express-rate-limit (all MIT), argon2 (MIT) and the
Cloudinary Node SDK (MIT).

## Images and assets

| Asset                                            | Source                                                                                                 | Licence               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | --------------------- |
| `client/public/favicon.svg` (two speech bubbles) | drawn for this project                                                                                 | MIT (this repo)       |
| Icons in the UI (❤️ 🤍 💬 ⚙️ 🌙 ☀️ and similar)  | Unicode emoji characters, drawn by the visitor's own operating system font; no image files are shipped | n/a (text characters) |

Seed data and demo avatars will use generated placeholders or images with a stated licence,
added to this table when they are introduced.

## Docker images

`mongo` and `redis` official images from Docker Hub, used unmodified for local development and CI.
