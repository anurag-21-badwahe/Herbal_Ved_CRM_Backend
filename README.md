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

## CRM API

Send `Authorization: Bearer <accessToken>` with protected requests. Admin users have all permissions. Managers can manage leads, calls, follow-ups and orders and view reports; telecallers can work with leads visible to them and their own activity/orders. Run `npm run db:seed` after deploying permission changes so roles receive the current permissions.

### Leads

- `POST /api/v1/leads` - Create a lead.
- `GET /api/v1/leads?page=1&limit=20&search=&status=&source=` - List visible leads.
- `GET /api/v1/leads/:id` - View lead, assignment history, recent calls and follow-ups.
- `PATCH /api/v1/leads/:id` - Update lead details/status.
- `PATCH /api/v1/leads/:id/assignment` - Assign or unassign a lead; assignments are recorded in lead history.
- `POST /api/v1/leads/import` - Import up to 500 leads as JSON (`{"leads":[...]}`) or CSV (`Content-Type: text/csv`, with a header row including `name,phone`). CSV columns may include the lead fields accepted by `POST /api/v1/leads`. Imports are atomic: invalid rows reject the whole batch.

### Calls and follow-ups

- `POST /api/v1/calls` - Record a call with direction, status and disposition. A `FOLLOW_UP` disposition can include `nextCallAt` and `followUpTitle` to create a reminder.
- `GET /api/v1/calls?from=YYYY-MM-DD&to=YYYY-MM-DD` - Paginated call history; date filters default to the current UTC month.
- `POST /api/v1/follow-ups` - Schedule a follow-up.
- `GET /api/v1/follow-ups` - List follow-ups; supports `status=PENDING|COMPLETED|CANCELLED|OVERDUE` and `leadId`.
- `GET /api/v1/follow-ups/reminders` - List pending reminders that are due/overdue (up to 100).
- `PATCH /api/v1/follow-ups/:id` - Reschedule, complete or cancel a follow-up.

Example call log:

```json
{
  "leadId": "<lead UUID>",
  "direction": "OUTBOUND",
  "status": "COMPLETED",
  "disposition": "FOLLOW_UP",
  "durationSeconds": 180,
  "nextCallAt": "2027-01-05T10:00:00.000Z",
  "followUpTitle": "Call about the product"
}
```

Calls are CRM records only; this starter does not place calls or integrate with a phone provider. Reminders are exposed through the API and are not sent by email/SMS.

### Customers and orders

- `POST /api/v1/customers`, `GET /api/v1/customers`, `GET /api/v1/customers/:id`, `PATCH /api/v1/customers/:id` - Manage customers. Telecallers can see customers associated with their leads or orders.
- `POST /api/v1/orders` - Create an order with customer, shipping address and line items. The API calculates subtotal and total from item prices, shipping and discount.
- `GET /api/v1/orders?from=YYYY-MM-DD&to=YYYY-MM-DD&status=` - List orders; date filters default to the current UTC month.
- `GET /api/v1/orders/:id`, `PATCH /api/v1/orders/:id` - View/update an order.
- `POST /api/v1/orders/:id/payments`, `PATCH /api/v1/orders/:id/payments/:paymentId` - Record or update payment status.
- `POST /api/v1/orders/:id/shipments`, `PATCH /api/v1/orders/:id/shipments/:shipmentId` - Record/update shipment and tracking details manually.

Order line items retain the supplied product name, SKU and unit price as a snapshot. Payment and shipment APIs update CRM records only; gateway and carrier integrations are not included.

Example order body:

```json
{
  "customerId": "<customer UUID>",
  "shippingAddress": {
    "line1": "12 Example Road",
    "city": "Pune",
    "state": "Maharashtra",
    "pincode": "411001"
  },
  "items": [
    { "productName": "Herbal product", "sku": "HV-001", "quantity": 2, "unitPrice": 499.00 }
  ],
  "shippingCharge": 50,
  "discount": 0,
  "paymentMethod": "PREPAID"
}
```

### Dashboard and reports

- `GET /api/v1/dashboard/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` - Date-filtered lead conversions, order value, paid revenue, call outcomes and active telecaller/manager performance. Dates are inclusive and default to the current UTC month.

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
- CRM endpoints are protected by the permission checks assigned during seeding. Re-run `npm run db:seed` after deploying permission changes.
