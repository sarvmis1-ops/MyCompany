-- Full 10-module ERP migration for MyCompanyDemo
-- Run in Supabase SQL Editor after 20261228130000_initial_schema.sql and 20261228150000_erp_modules.sql

-- ---------------------------------------------------------------------------
-- Finance: Payments (Customer Receipts & Vendor Payments)
-- ---------------------------------------------------------------------------

create table if not exists public.payments (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    document_number text not null,
    direction text not null check (direction in ('incoming', 'outgoing')),
    partner_id uuid not null,
    invoice_id uuid,
    bill_id uuid,
    payment_date date not null default current_date,
    payment_method text not null default 'bank_transfer'
        check (payment_method in ('cash', 'card', 'bank_transfer', 'check')),
    currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
    amount numeric(14, 2) not null check (amount > 0),
    reference text,
    notes text,
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, document_number),
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete restrict,
    foreign key (invoice_id, organization_id)
        references public.sales_invoices(id, organization_id) on delete set null,
    foreign key (bill_id, organization_id)
        references public.vendor_bills(id, organization_id) on delete set null
);

create or replace function public.record_payment(
    p_organization_id uuid,
    p_direction text,
    p_partner_id uuid,
    p_amount numeric,
    p_payment_date date default current_date,
    p_payment_method text default 'bank_transfer',
    p_currency_code text default 'USD',
    p_invoice_id uuid default null,
    p_bill_id uuid default null,
    p_reference text default null,
    p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_payment_id uuid;
    v_doc_num text;
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_direction not in ('incoming', 'outgoing') then
        raise exception 'Invalid payment direction';
    end if;

    if p_amount is null or p_amount <= 0 then
        raise exception 'Payment amount must be positive';
    end if;

    v_doc_num := public.next_document_number(p_organization_id, 'payment', 'PAY');

    insert into public.payments (
        organization_id, document_number, direction, partner_id, invoice_id, bill_id,
        payment_date, payment_method, currency_code, amount, reference, notes, created_by
    )
    values (
        p_organization_id, v_doc_num, p_direction, p_partner_id, p_invoice_id, p_bill_id,
        coalesce(p_payment_date, current_date), coalesce(p_payment_method, 'bank_transfer'),
        coalesce(nullif(upper(btrim(p_currency_code)), ''), 'USD'),
        p_amount, nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
    )
    returning id into v_payment_id;

    if p_invoice_id is not null then
        update public.sales_invoices
        set status = 'paid'
        where id = p_invoice_id and organization_id = p_organization_id and status <> 'cancelled';
    end if;

    if p_bill_id is not null then
        update public.vendor_bills
        set status = 'paid'
        where id = p_bill_id and organization_id = p_organization_id and status <> 'cancelled';
    end if;

    return v_payment_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Manufacturing: BOMs & Production Orders
-- ---------------------------------------------------------------------------

create table if not exists public.boms (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    code text not null check (char_length(btrim(code)) between 1 and 40),
    name text not null check (char_length(btrim(name)) between 1 and 200),
    product_item_id uuid not null,
    output_quantity numeric(14, 3) not null default 1 check (output_quantity > 0),
    notes text,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, code),
    foreign key (product_item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create trigger boms_touch_updated_at
before update on public.boms
for each row execute function public.touch_updated_at();

create table if not exists public.bom_lines (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    bom_id uuid not null,
    component_item_id uuid not null,
    quantity numeric(14, 3) not null check (quantity > 0),
    created_at timestamptz not null default now(),
    foreign key (bom_id, organization_id)
        references public.boms(id, organization_id) on delete cascade,
    foreign key (component_item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create table if not exists public.production_orders (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    document_number text not null,
    bom_id uuid,
    product_item_id uuid not null,
    warehouse_id uuid,
    quantity numeric(14, 3) not null default 1 check (quantity > 0),
    scheduled_date date not null default current_date,
    status text not null default 'draft'
        check (status in ('draft', 'planned', 'in_progress', 'completed', 'cancelled')),
    notes text,
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, document_number),
    foreign key (bom_id, organization_id)
        references public.boms(id, organization_id) on delete set null,
    foreign key (product_item_id, organization_id)
        references public.items(id, organization_id) on delete restrict,
    foreign key (warehouse_id, organization_id)
        references public.warehouses(id, organization_id) on delete set null
);

create trigger production_orders_touch_updated_at
before update on public.production_orders
for each row execute function public.touch_updated_at();

create or replace function public.create_production_order(
    p_organization_id uuid,
    p_bom_id uuid,
    p_product_item_id uuid,
    p_warehouse_id uuid,
    p_quantity numeric,
    p_scheduled_date date default current_date,
    p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_id uuid;
    v_doc text;
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    v_doc := public.next_document_number(p_organization_id, 'production_order', 'MO');

    insert into public.production_orders (
        organization_id, document_number, bom_id, product_item_id, warehouse_id,
        quantity, scheduled_date, status, notes, created_by
    )
    values (
        p_organization_id, v_doc, p_bom_id, p_product_item_id, p_warehouse_id,
        p_quantity, coalesce(p_scheduled_date, current_date), 'planned',
        nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
    )
    returning id into v_id;

    return v_id;
end;
$$;

create or replace function public.complete_production_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order public.production_orders%rowtype;
    v_wh_id uuid;
    v_line record;
    v_bom_out numeric(14, 3) := 1;
begin
    select * into v_order from public.production_orders where id = p_order_id;
    if not found then
        raise exception 'Production order not found';
    end if;

    if not public.has_org_role(v_order.organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if v_order.status = 'completed' then
        raise exception 'Production order is already completed';
    end if;

    v_wh_id := v_order.warehouse_id;
    if v_wh_id is null then
        select id into v_wh_id from public.warehouses
        where organization_id = v_order.organization_id and is_active
        order by is_default desc, created_at asc limit 1;
    end if;

    if v_wh_id is not null then
        if v_order.bom_id is not null then
            select output_quantity into v_bom_out from public.boms where id = v_order.bom_id;
            for v_line in
                select component_item_id, quantity from public.bom_lines where bom_id = v_order.bom_id
            loop
                perform public.record_stock_movement(
                    v_order.organization_id, v_wh_id, v_line.component_item_id, 'out',
                    round((v_line.quantity / greatest(v_bom_out, 0.001)) * v_order.quantity, 3),
                    0, current_date, 'Production Consume', v_order.document_number,
                    'Consumed by ' || v_order.document_number
                );
            end loop;
        end if;

        perform public.record_stock_movement(
            v_order.organization_id, v_wh_id, v_order.product_item_id, 'in',
            v_order.quantity, 0, current_date, 'Production Output', v_order.document_number,
            'Finished goods from ' || v_order.document_number
        );
    end if;

    update public.production_orders
    set status = 'completed'
    where id = v_order.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Retail POS: Sessions & POS Orders
-- ---------------------------------------------------------------------------

create table if not exists public.pos_sessions (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    register_name text not null default 'Main Register',
    opened_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    opening_cash numeric(14, 2) not null default 0 check (opening_cash >= 0),
    closing_cash numeric(14, 2),
    status text not null default 'open' check (status in ('open', 'closed')),
    opened_at timestamptz not null default now(),
    closed_at timestamptz,
    unique (id, organization_id)
);

create table if not exists public.pos_orders (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    session_id uuid,
    partner_id uuid,
    warehouse_id uuid,
    document_number text not null,
    payment_method text not null default 'cash' check (payment_method in ('cash', 'card', 'transfer')),
    discount_percent numeric(5, 2) not null default 0 check (discount_percent between 0 and 100),
    subtotal numeric(14, 2) not null default 0,
    total numeric(14, 2) not null default 0,
    paid_amount numeric(14, 2) not null default 0,
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, document_number),
    foreign key (session_id, organization_id)
        references public.pos_sessions(id, organization_id) on delete set null,
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete set null,
    foreign key (warehouse_id, organization_id)
        references public.warehouses(id, organization_id) on delete set null
);

create table if not exists public.pos_order_lines (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    pos_order_id uuid not null,
    item_id uuid not null,
    item_name text not null,
    quantity numeric(14, 3) not null check (quantity > 0),
    unit_price numeric(14, 2) not null check (unit_price >= 0),
    line_total numeric(14, 2) generated always as (round(quantity * unit_price, 2)) stored,
    foreign key (pos_order_id, organization_id)
        references public.pos_orders(id, organization_id) on delete cascade,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create or replace function public.complete_pos_sale(
    p_organization_id uuid,
    p_session_id uuid,
    p_partner_id uuid,
    p_warehouse_id uuid,
    p_payment_method text,
    p_discount_percent numeric,
    p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order_id uuid;
    v_doc text;
    v_line jsonb;
    v_subtotal numeric(14, 2) := 0;
    v_total numeric(14, 2) := 0;
    v_item_id uuid;
    v_name text;
    v_qty numeric(14, 3);
    v_price numeric(14, 2);
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then
        raise exception 'Cart is empty';
    end if;

    v_doc := public.next_document_number(p_organization_id, 'pos_order', 'POS');

    for v_line in select value from jsonb_array_elements(p_lines)
    loop
        v_qty := (v_line ->> 'quantity')::numeric;
        v_price := (v_line ->> 'unit_price')::numeric;
        v_subtotal := v_subtotal + round(v_qty * v_price, 2);
    end loop;

    v_total := round(v_subtotal * (1 - coalesce(p_discount_percent, 0) / 100), 2);

    insert into public.pos_orders (
        organization_id, session_id, partner_id, warehouse_id, document_number,
        payment_method, discount_percent, subtotal, total, paid_amount, created_by
    )
    values (
        p_organization_id, p_session_id, p_partner_id, p_warehouse_id, v_doc,
        coalesce(p_payment_method, 'cash'), coalesce(p_discount_percent, 0),
        v_subtotal, v_total, v_total, auth.uid()
    )
    returning id into v_order_id;

    for v_line in select value from jsonb_array_elements(p_lines)
    loop
        v_item_id := (v_line ->> 'item_id')::uuid;
        v_name := btrim(coalesce(v_line ->> 'item_name', 'Item'));
        v_qty := (v_line ->> 'quantity')::numeric;
        v_price := (v_line ->> 'unit_price')::numeric;

        insert into public.pos_order_lines (
            organization_id, pos_order_id, item_id, item_name, quantity, unit_price
        )
        values (p_organization_id, v_order_id, v_item_id, v_name, v_qty, v_price);

        if p_warehouse_id is not null then
            perform public.record_stock_movement(
                p_organization_id, p_warehouse_id, v_item_id, 'out', v_qty, 0,
                current_date, 'POS Sale', v_doc, 'Retail checkout ' || v_doc
            );
        end if;
    end loop;

    return v_order_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- HR: Recruitment Candidates, Leave Requests, Payslips
-- ---------------------------------------------------------------------------

create table if not exists public.candidates (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    full_name text not null check (char_length(btrim(full_name)) between 1 and 160),
    position text not null check (char_length(btrim(position)) between 1 and 160),
    email text,
    phone text,
    stage text not null default 'new'
        check (stage in ('new', 'screening', 'interview', 'offer', 'hired', 'rejected')),
    expected_salary numeric(14, 2) not null default 0 check (expected_salary >= 0),
    rating integer not null default 3 check (rating between 1 and 5),
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create trigger candidates_touch_updated_at
before update on public.candidates
for each row execute function public.touch_updated_at();

create table if not exists public.leave_requests (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    employee_id uuid not null,
    leave_type text not null default 'annual'
        check (leave_type in ('annual', 'sick', 'remote', 'unpaid')),
    start_date date not null,
    end_date date not null,
    days numeric(5, 1) not null default 1 check (days > 0),
    status text not null default 'pending'
        check (status in ('pending', 'approved', 'rejected')),
    reason text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (employee_id, organization_id)
        references public.employees(id, organization_id) on delete cascade
);

create trigger leave_requests_touch_updated_at
before update on public.leave_requests
for each row execute function public.touch_updated_at();

create table if not exists public.payslips (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    document_number text not null,
    employee_id uuid not null,
    period_label text not null,
    hours_worked numeric(7, 2) not null default 0 check (hours_worked >= 0),
    hourly_rate numeric(12, 2) not null default 0 check (hourly_rate >= 0),
    bonus numeric(12, 2) not null default 0 check (bonus >= 0),
    deductions numeric(12, 2) not null default 0 check (deductions >= 0),
    net_pay numeric(14, 2) generated always as (round(hours_worked * hourly_rate + bonus - deductions, 2)) stored,
    status text not null default 'draft' check (status in ('draft', 'approved', 'paid')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (organization_id, document_number),
    foreign key (employee_id, organization_id)
        references public.employees(id, organization_id) on delete restrict
);

create trigger payslips_touch_updated_at
before update on public.payslips
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Transport: Vehicles & Fleet Logs
-- ---------------------------------------------------------------------------

create table if not exists public.vehicles (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    plate_number text not null check (char_length(btrim(plate_number)) between 1 and 40),
    model text not null check (char_length(btrim(model)) between 1 and 160),
    vehicle_year integer,
    driver_employee_id uuid,
    odometer_km numeric(12, 1) not null default 0 check (odometer_km >= 0),
    status text not null default 'available' check (status in ('available', 'in_use', 'maintenance')),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, plate_number),
    foreign key (driver_employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null
);

create trigger vehicles_touch_updated_at
before update on public.vehicles
for each row execute function public.touch_updated_at();

create table if not exists public.vehicle_logs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    vehicle_id uuid not null,
    log_type text not null default 'trip' check (log_type in ('trip', 'fuel', 'maintenance')),
    log_date date not null default current_date,
    odometer_km numeric(12, 1) not null default 0 check (odometer_km >= 0),
    cost numeric(12, 2) not null default 0 check (cost >= 0),
    notes text,
    created_at timestamptz not null default now(),
    foreign key (vehicle_id, organization_id)
        references public.vehicles(id, organization_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- RLS & Grants
-- ---------------------------------------------------------------------------

do $$
declare
    t text;
begin
    foreach t in array array[
        'payments', 'boms', 'bom_lines', 'production_orders',
        'pos_sessions', 'pos_orders', 'pos_order_lines',
        'candidates', 'leave_requests', 'payslips',
        'vehicles', 'vehicle_logs'
    ]
    loop
        execute format('alter table public.%I enable row level security', t);
        execute format(
            'drop policy if exists "members read %1$s" on public.%1$I;
             create policy "members read %1$s" on public.%1$I for select to authenticated
             using (public.is_org_member(organization_id));', t);
        execute format(
            'drop policy if exists "members write %1$s" on public.%1$I;
             create policy "members write %1$s" on public.%1$I for all to authenticated
             using (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]))
             with check (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]));', t);
    end loop;
end $$;

grant select, insert, update, delete on
    public.payments, public.boms, public.bom_lines, public.production_orders,
    public.pos_sessions, public.pos_orders, public.pos_order_lines,
    public.candidates, public.leave_requests, public.payslips,
    public.vehicles, public.vehicle_logs
to authenticated;

revoke all on function public.record_payment(uuid, text, uuid, numeric, date, text, text, uuid, uuid, text, text) from public, anon;
revoke all on function public.create_production_order(uuid, uuid, uuid, uuid, numeric, date, text) from public, anon;
revoke all on function public.complete_production_order(uuid) from public, anon;
revoke all on function public.complete_pos_sale(uuid, uuid, uuid, uuid, text, numeric, jsonb) from public, anon;

grant execute on function public.record_payment(uuid, text, uuid, numeric, date, text, text, uuid, uuid, text, text) to authenticated;
grant execute on function public.create_production_order(uuid, uuid, uuid, uuid, numeric, date, text) to authenticated;
grant execute on function public.complete_production_order(uuid) to authenticated;
grant execute on function public.complete_pos_sale(uuid, uuid, uuid, uuid, text, numeric, jsonb) to authenticated;
