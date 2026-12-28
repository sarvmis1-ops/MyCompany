# MyCompany Supabase clone

This is a new, independent React application modeled after the LSFusion MyCompany ERP/CRM workspace (`demo.lsfusion.org/mycompany`). It covers login, organization setup, a tabbed MDI workspace, Dashboard KPIs & SVG charts, CRM Leads Kanban, Sales Orders & Invoices, Purchase Orders & Vendor Bills, Inventory Warehouses/Balances/Movements, Projects, Tasks Kanban & Gantt, Time Entries, Shift Schedule, Activities Calendar, and Master Data (Partners, Items, Categories, Units, Employees).

## Set up Supabase

1. Create a new Supabase project.
2. In the Supabase SQL Editor, run `supabase/migrations/20261228130000_initial_schema.sql`, followed by `supabase/migrations/20261228150000_erp_modules.sql`.
3. Copy `.env.example` to `.env.local`.
4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` using the project URL and publishable/anon key from Supabase Project Settings → API.
5. Do not put a service-role key in `.env.local` or any `VITE_*` variable.
6. In Supabase Authentication settings, configure the site URL and email confirmation/SMTP behavior for the environments where the clone will run.

## Run locally (Windows PowerShell)

```powershell
npm.cmd install
npm.cmd run dev
```

Open the localhost URL printed by Vite. `.env.local` is ignored by git.

## Data/security notes

- The database is empty by design. No hosted demo data or credentials are copied.
- All business records are organization-scoped and protected with row-level security.
- New accounts create an organization through the `create_organization` RPC.
- Sales invoice numbering and totals are calculated transactionally by PostgreSQL.
- Records are archived instead of hard-deleted in the UI.
- This is a working starter clone, not a byte-for-byte or feature-complete recreation of the original LSFusion application. Modules that require backend logic absent from the downloaded mirror are not represented as working features.
