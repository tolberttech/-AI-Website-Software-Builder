# My application

React, Express and PostgreSQL. The first account to register becomes the administrator.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `PORT` | Port to listen on, 3000 by default |
| `APP_URL` | Public address; cookies are marked Secure when it starts with https |

    npm install
    npm run build
    DATABASE_URL=postgresql://localhost/app npm start

`npm test` writes test data, so point `DATABASE_URL` at an empty test database. Migrations in `migrations/` run at startup, once each.
