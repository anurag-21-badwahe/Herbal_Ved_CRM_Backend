# Herbal Ved CRM Backend

Internal CRM backend for Herbal Ved. Stack: Express, TypeScript, Prisma ORM 7 and Neon PostgreSQL.

## Requirements

- Node.js 20.19+ (or a newer supported LTS)
- npm
- Neon PostgreSQL project

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in the Neon connection strings and secrets.

3. Generate Prisma Client:

   ```bash
   npm run prisma:generate
   ```

4. Create and apply the first migration:

   ```bash
   npm run db:migrate:dev -- --name init
   ```

5. Create the initial roles, permissions and admin account:

   ```bash
   npm run db:seed
   ```

6. Start the development server:

   ```bash
   npm run dev
   ```

## Health endpoints

- `GET /api/v1/health` - API health
- `GET /api/v1/health/db` - Database connectivity

## Production deployment

- Push this repository to a private GitHub repository.
- Create a Render Web Service from the repository.
- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Health check path: `/api/v1/health`
- Configure `DATABASE_URL`, `DIRECT_URL`, `FRONTEND_URL`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` in Render.

Apply production migrations using:

```bash
npm run db:migrate:deploy
```

Do not use `prisma migrate dev` in production.

## Important

- Never commit `.env`.
- Keep Neon pooled URL in `DATABASE_URL` for the running application.
- Keep Neon direct URL in `DIRECT_URL` for Prisma migrations.
- Do not expose database URLs or JWT secrets to frontend code.
- This starter currently provides health checks and the database foundation. Authentication and CRM endpoints are the next implementation milestone.
