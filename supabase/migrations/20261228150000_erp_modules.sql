-- Incremental ERP modules migration for MyCompany Supabase clone
-- Run this in Supabase SQL Editor after 20261228130000_initial_schema.sql

create table if not exists public.document_counters (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    doc_type text not null,
    last_number bigint not null default 0 check (last_number >= 0),
    primary key (organization_id, doc_type)
);

revoke all on public.document_counters from anon, authenticated;

create or replace function public.next_document_number(
    p_organization_id uuid,
    p_doc_type text,
    p_prefix text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_number bigint;
begin
    insert into public.document_counters as c (organization_id, doc_type, last_number)
    values (p_organization_id, p_doc_type, 1)
    on conflict (organization_id, doc_type)
    do update set last_number = c.last_number + 1
    returning last_number into v_number;

    return p_prefix || '-' || case
        when v_number < 1000000 then lpad(v_number::text, 6, '0')
        else v_number::text
    end;
end;
$$;

revoke all on function public.next_document_number(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Employees & Warehouses (Master Data)
-- ---------------------------------------------------------------------------

create table if not exists public.employees (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    full_name text not null check (char_length(btrim(full_name)) between 1 and 160),
    email text,
    phone text,
    job_title text,
    department text,
    hourly_rate numeric(12, 2) not null default 0 check (hourly_rate >= 0),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id)
);

create trigger employees_touch_updated_at
before update on public.employees
for each row execute function public.touch_updated_at();

create index if not exists employees_org_active_idx
    on public.employees (organization_id, is_active, full_name);

create table if not exists public.warehouses (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    code text not null check (char_length(btrim(code)) between 1 and 40),
    name text not null check (char_length(btrim(name)) between 1 and 160),
    address text,
    is_default boolean not null default false,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, code)
);

create trigger warehouses_touch_updated_at
before update on public.warehouses
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Inventory: Stock Balances & Stock Movements
-- ---------------------------------------------------------------------------

create table if not exists public.stock_balances (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    warehouse_id uuid not null,
    item_id uuid not null,
    quantity numeric(14, 3) not null default 0,
    updated_at timestamptz not null default now(),
    primary key (warehouse_id, item_id),
    foreign key (warehouse_id, organization_id)
        references public.warehouses(id, organization_id) on delete cascade,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete cascade
);

create table if not exists public.stock_movements (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    warehouse_id uuid not null,
    item_id uuid not null,
    movement_type text not null check (movement_type in ('in', 'out', 'adjustment')),
    quantity numeric(14, 3) not null check (quantity <> 0),
    unit_cost numeric(14, 2) not null default 0 check (unit_cost >= 0),
    movement_date date not null default current_date,
    reference_type text,
    reference_number text,
    notes text,
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    foreign key (warehouse_id, organization_id)
        references public.warehouses(id, organization_id) on delete restrict,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create index if not exists stock_movements_org_date_idx
    on public.stock_movements (organization_id, movement_date desc, created_at desc);

create or replace function public.record_stock_movement(
    p_organization_id uuid,
    p_warehouse_id uuid,
    p_item_id uuid,
    p_movement_type text,
    p_quantity numeric,
    p_unit_cost numeric default 0,
    p_movement_date date default current_date,
    p_reference_type text default null,
    p_reference_number text default null,
    p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_movement_id uuid;
    v_delta numeric(14, 3);
    v_new_total numeric(14, 3);
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_movement_type not in ('in', 'out', 'adjustment') then
        raise exception 'Invalid movement type';
    end if;

    if p_quantity is null or p_quantity = 0 then
        raise exception 'Movement quantity cannot be zero';
    end if;

    if p_movement_type in ('in', 'out') and p_quantity < 0 then
        raise exception 'Receipt/shipment quantity must be positive';
    end if;

    if not exists (
        select 1 from public.warehouses w
        where w.id = p_warehouse_id and w.organization_id = p_organization_id and w.is_active
    ) then
        raise exception 'Warehouse is missing or inactive';
    end if;

    if not exists (
        select 1 from public.items i
        where i.id = p_item_id and i.organization_id = p_organization_id
    ) then
        raise exception 'Item does not belong to this organization';
    end if;

    v_delta := case
        when p_movement_type = 'in' then abs(p_quantity)
        when p_movement_type = 'out' then -abs(p_quantity)
        else p_quantity
    end;

    insert into public.stock_movements (
        organization_id, warehouse_id, item_id, movement_type, quantity,
        unit_cost, movement_date, reference_type, reference_number, notes, created_by
    )
    values (
        p_organization_id, p_warehouse_id, p_item_id, p_movement_type, p_quantity,
        coalesce(p_unit_cost, 0), coalesce(p_movement_date, current_date),
        nullif(btrim(coalesce(p_reference_type, '')), ''),
        nullif(btrim(coalesce(p_reference_number, '')), ''),
        nullif(btrim(coalesce(p_notes, '')), ''),
        auth.uid()
    )
    returning id into v_movement_id;

    insert into public.stock_balances as sb (organization_id, warehouse_id, item_id, quantity, updated_at)
    values (p_organization_id, p_warehouse_id, p_item_id, greatest(0, v_delta), now())
    on conflict (warehouse_id, item_id)
    do update set
        quantity = greatest(0, sb.quantity + v_delta),
        updated_at = now();

    select coalesce(sum(sb.quantity), 0)
    into v_new_total
    from public.stock_balances sb
    where sb.organization_id = p_organization_id
      and sb.item_id = p_item_id;

    update public.items
    set stock_quantity = v_new_total
    where id = p_item_id and organization_id = p_organization_id;

    return v_movement_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- CRM: Leads
-- ---------------------------------------------------------------------------

create table if not exists public.leads (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    title text not null check (char_length(btrim(title)) between 1 and 200),
    lead_type text not null default 'Opportunity',
    partner_id uuid,
    customer_name text,
    stage text not null default 'new'
        check (stage in ('new', 'qualified', 'proposal', 'negotiation', 'won', 'lost')),
    priority text not null default 'medium'
        check (priority in ('low', 'medium', 'high', 'urgent')),
    expected_revenue numeric(14, 2) not null default 0 check (expected_revenue >= 0),
    probability integer not null default 20 check (probability between 0 and 100),
    expected_closing date,
    assigned_employee_id uuid,
    source text,
    tags text[] not null default '{}',
    sort_order integer not null default 1,
    description text,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete set null,
    foreign key (assigned_employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null
);

create trigger leads_touch_updated_at
before update on public.leads
for each row execute function public.touch_updated_at();

create index if not exists leads_org_stage_idx
    on public.leads (organization_id, is_active, stage, sort_order);

-- ---------------------------------------------------------------------------
-- Sales Orders
-- ---------------------------------------------------------------------------

create table if not exists public.sales_orders (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    partner_id uuid not null,
    warehouse_id uuid,
    lead_id uuid,
    document_number text not null,
    order_date date not null default current_date,
    delivery_date date,
    currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
    status text not null default 'draft'
        check (status in ('draft', 'confirmed', 'shipped', 'invoiced', 'cancelled')),
    notes text,
    subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
    tax_total numeric(14, 2) not null default 0 check (tax_total >= 0),
    total numeric(14, 2) not null default 0 check (total >= 0),
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, document_number),
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete restrict,
    foreign key (warehouse_id, organization_id)
        references public.warehouses(id, organization_id) on delete set null,
    foreign key (lead_id, organization_id)
        references public.leads(id, organization_id) on delete set null
);

create trigger sales_orders_touch_updated_at
before update on public.sales_orders
for each row execute function public.touch_updated_at();

create table if not exists public.sales_order_lines (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    order_id uuid not null,
    line_number integer not null check (line_number > 0),
    item_id uuid,
    description text not null check (char_length(btrim(description)) between 1 and 300),
    quantity numeric(14, 3) not null check (quantity > 0),
    unit_price numeric(14, 2) not null check (unit_price >= 0),
    tax_rate numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
    line_subtotal numeric(14, 2)
        generated always as (round(quantity * unit_price, 2)) stored,
    tax_amount numeric(14, 2)
        generated always as (round(quantity * unit_price * tax_rate / 100, 2)) stored,
    created_at timestamptz not null default now(),
    unique (order_id, line_number),
    foreign key (order_id, organization_id)
        references public.sales_orders(id, organization_id) on delete cascade,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create or replace function public.recalculate_sales_order_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order_id uuid;
    v_organization_id uuid;
    v_subtotal numeric(14, 2);
    v_tax_total numeric(14, 2);
begin
    v_order_id := coalesce(new.order_id, old.order_id);
    v_organization_id := coalesce(new.organization_id, old.organization_id);

    select coalesce(sum(l.line_subtotal), 0), coalesce(sum(l.tax_amount), 0)
    into v_subtotal, v_tax_total
    from public.sales_order_lines l
    where l.order_id = v_order_id and l.organization_id = v_organization_id;

    update public.sales_orders
    set subtotal = v_subtotal, tax_total = v_tax_total, total = v_subtotal + v_tax_total
    where id = v_order_id and organization_id = v_organization_id;

    return null;
end;
$$;

create trigger sales_order_lines_recalculate_totals
after insert or update or delete on public.sales_order_lines
for each row execute function public.recalculate_sales_order_totals();

create or replace function public.create_sales_order(
    p_organization_id uuid,
    p_partner_id uuid,
    p_warehouse_id uuid,
    p_order_date date,
    p_delivery_date date,
    p_currency_code text,
    p_notes text,
    p_lines jsonb,
    p_lead_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order_id uuid;
    v_doc_num text;
    v_line jsonb;
    v_line_number integer := 0;
    v_item_id uuid;
    v_description text;
    v_quantity numeric(14, 3);
    v_unit_price numeric(14, 2);
    v_tax_rate numeric(5, 2);
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then
        raise exception 'Sales order must contain at least one line';
    end if;

    v_doc_num := public.next_document_number(p_organization_id, 'sales_order', 'SO');

    insert into public.sales_orders (
        organization_id, partner_id, warehouse_id, lead_id, document_number,
        order_date, delivery_date, currency_code, notes, created_by
    )
    values (
        p_organization_id, p_partner_id, p_warehouse_id, p_lead_id, v_doc_num,
        coalesce(p_order_date, current_date), p_delivery_date,
        coalesce(nullif(upper(btrim(p_currency_code)), ''), 'USD'),
        nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
    )
    returning id into v_order_id;

    for v_line in select value from jsonb_array_elements(p_lines)
    loop
        v_line_number := v_line_number + 1;
        v_item_id := nullif(v_line ->> 'item_id', '')::uuid;
        v_description := btrim(coalesce(v_line ->> 'description', ''));
        v_quantity := (v_line ->> 'quantity')::numeric;
        v_unit_price := (v_line ->> 'unit_price')::numeric;
        v_tax_rate := coalesce((v_line ->> 'tax_rate')::numeric, 0);

        if v_description = '' or v_quantity is null or v_quantity <= 0 or v_unit_price is null or v_unit_price < 0 then
            raise exception 'Sales order line % has invalid values', v_line_number;
        end if;

        insert into public.sales_order_lines (
            organization_id, order_id, line_number, item_id, description, quantity, unit_price, tax_rate
        )
        values (
            p_organization_id, v_order_id, v_line_number, v_item_id, v_description, v_quantity, v_unit_price, v_tax_rate
        );
    end loop;

    return v_order_id;
end;
$$;

create or replace function public.convert_sales_order_to_invoice(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order public.sales_orders%rowtype;
    v_lines jsonb;
    v_invoice_id uuid;
begin
    select * into v_order from public.sales_orders where id = p_order_id;
    if not found then
        raise exception 'Sales order not found';
    end if;

    if not public.has_org_role(v_order.organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    select jsonb_agg(
        jsonb_build_object(
            'item_id', l.item_id,
            'description', l.description,
            'quantity', l.quantity,
            'unit_price', l.unit_price,
            'tax_rate', l.tax_rate
        ) order by l.line_number
    )
    into v_lines
    from public.sales_order_lines l
    where l.order_id = v_order.id and l.organization_id = v_order.organization_id;

    v_invoice_id := public.create_sales_invoice(
        v_order.organization_id,
        v_order.partner_id,
        current_date,
        current_date + 14,
        v_order.currency_code,
        coalesce('Created from ' || v_order.document_number || E'\n' || v_order.notes, 'Created from ' || v_order.document_number),
        v_lines
    );

    update public.sales_orders
    set status = 'invoiced'
    where id = v_order.id;

    return v_invoice_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchase Orders & Vendor Bills
-- ---------------------------------------------------------------------------

create table if not exists public.purchase_orders (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    partner_id uuid not null,
    warehouse_id uuid,
    document_number text not null,
    order_date date not null default current_date,
    expected_date date,
    currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
    status text not null default 'draft'
        check (status in ('draft', 'ordered', 'received', 'billed', 'cancelled')),
    notes text,
    subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
    tax_total numeric(14, 2) not null default 0 check (tax_total >= 0),
    total numeric(14, 2) not null default 0 check (total >= 0),
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, document_number),
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete restrict,
    foreign key (warehouse_id, organization_id)
        references public.warehouses(id, organization_id) on delete set null
);

create trigger purchase_orders_touch_updated_at
before update on public.purchase_orders
for each row execute function public.touch_updated_at();

create table if not exists public.purchase_order_lines (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    order_id uuid not null,
    line_number integer not null check (line_number > 0),
    item_id uuid,
    description text not null check (char_length(btrim(description)) between 1 and 300),
    quantity numeric(14, 3) not null check (quantity > 0),
    unit_price numeric(14, 2) not null check (unit_price >= 0),
    tax_rate numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
    line_subtotal numeric(14, 2)
        generated always as (round(quantity * unit_price, 2)) stored,
    tax_amount numeric(14, 2)
        generated always as (round(quantity * unit_price * tax_rate / 100, 2)) stored,
    created_at timestamptz not null default now(),
    unique (order_id, line_number),
    foreign key (order_id, organization_id)
        references public.purchase_orders(id, organization_id) on delete cascade,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create or replace function public.recalculate_purchase_order_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order_id uuid;
    v_organization_id uuid;
    v_subtotal numeric(14, 2);
    v_tax_total numeric(14, 2);
begin
    v_order_id := coalesce(new.order_id, old.order_id);
    v_organization_id := coalesce(new.organization_id, old.organization_id);

    select coalesce(sum(l.line_subtotal), 0), coalesce(sum(l.tax_amount), 0)
    into v_subtotal, v_tax_total
    from public.purchase_order_lines l
    where l.order_id = v_order_id and l.organization_id = v_organization_id;

    update public.purchase_orders
    set subtotal = v_subtotal, tax_total = v_tax_total, total = v_subtotal + v_tax_total
    where id = v_order_id and organization_id = v_organization_id;

    return null;
end;
$$;

create trigger purchase_order_lines_recalculate_totals
after insert or update or delete on public.purchase_order_lines
for each row execute function public.recalculate_purchase_order_totals();

create or replace function public.create_purchase_order(
    p_organization_id uuid,
    p_partner_id uuid,
    p_warehouse_id uuid,
    p_order_date date,
    p_expected_date date,
    p_currency_code text,
    p_notes text,
    p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_order_id uuid;
    v_doc_num text;
    v_line jsonb;
    v_line_number integer := 0;
    v_item_id uuid;
    v_description text;
    v_quantity numeric(14, 3);
    v_unit_price numeric(14, 2);
    v_tax_rate numeric(5, 2);
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then
        raise exception 'Purchase order must contain at least one line';
    end if;

    v_doc_num := public.next_document_number(p_organization_id, 'purchase_order', 'PO');

    insert into public.purchase_orders (
        organization_id, partner_id, warehouse_id, document_number,
        order_date, expected_date, currency_code, notes, created_by
    )
    values (
        p_organization_id, p_partner_id, p_warehouse_id, v_doc_num,
        coalesce(p_order_date, current_date), p_expected_date,
        coalesce(nullif(upper(btrim(p_currency_code)), ''), 'USD'),
        nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
    )
    returning id into v_order_id;

    for v_line in select value from jsonb_array_elements(p_lines)
    loop
        v_line_number := v_line_number + 1;
        v_item_id := nullif(v_line ->> 'item_id', '')::uuid;
        v_description := btrim(coalesce(v_line ->> 'description', ''));
        v_quantity := (v_line ->> 'quantity')::numeric;
        v_unit_price := (v_line ->> 'unit_price')::numeric;
        v_tax_rate := coalesce((v_line ->> 'tax_rate')::numeric, 0);

        if v_description = '' or v_quantity is null or v_quantity <= 0 or v_unit_price is null or v_unit_price < 0 then
            raise exception 'Purchase order line % has invalid values', v_line_number;
        end if;

        insert into public.purchase_order_lines (
            organization_id, order_id, line_number, item_id, description, quantity, unit_price, tax_rate
        )
        values (
            p_organization_id, v_order_id, v_line_number, v_item_id, v_description, v_quantity, v_unit_price, v_tax_rate
        );
    end loop;

    return v_order_id;
end;
$$;

create table if not exists public.vendor_bills (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    partner_id uuid not null,
    purchase_order_id uuid,
    document_number text not null,
    issue_date date not null default current_date,
    due_date date,
    currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
    status text not null default 'draft'
        check (status in ('draft', 'approved', 'paid', 'cancelled')),
    notes text,
    subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
    tax_total numeric(14, 2) not null default 0 check (tax_total >= 0),
    total numeric(14, 2) not null default 0 check (total >= 0),
    created_by uuid not null default auth.uid() references auth.users(id) on delete restrict,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, document_number),
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete restrict,
    foreign key (purchase_order_id, organization_id)
        references public.purchase_orders(id, organization_id) on delete set null
);

create trigger vendor_bills_touch_updated_at
before update on public.vendor_bills
for each row execute function public.touch_updated_at();

create table if not exists public.vendor_bill_lines (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    bill_id uuid not null,
    line_number integer not null check (line_number > 0),
    item_id uuid,
    description text not null check (char_length(btrim(description)) between 1 and 300),
    quantity numeric(14, 3) not null check (quantity > 0),
    unit_price numeric(14, 2) not null check (unit_price >= 0),
    tax_rate numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
    line_subtotal numeric(14, 2)
        generated always as (round(quantity * unit_price, 2)) stored,
    tax_amount numeric(14, 2)
        generated always as (round(quantity * unit_price * tax_rate / 100, 2)) stored,
    created_at timestamptz not null default now(),
    unique (bill_id, line_number),
    foreign key (bill_id, organization_id)
        references public.vendor_bills(id, organization_id) on delete cascade,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create or replace function public.recalculate_vendor_bill_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_bill_id uuid;
    v_organization_id uuid;
    v_subtotal numeric(14, 2);
    v_tax_total numeric(14, 2);
begin
    v_bill_id := coalesce(new.bill_id, old.bill_id);
    v_organization_id := coalesce(new.organization_id, old.organization_id);

    select coalesce(sum(l.line_subtotal), 0), coalesce(sum(l.tax_amount), 0)
    into v_subtotal, v_tax_total
    from public.vendor_bill_lines l
    where l.bill_id = v_bill_id and l.organization_id = v_organization_id;

    update public.vendor_bills
    set subtotal = v_subtotal, tax_total = v_tax_total, total = v_subtotal + v_tax_total
    where id = v_bill_id and organization_id = v_organization_id;

    return null;
end;
$$;

create trigger vendor_bill_lines_recalculate_totals
after insert or update or delete on public.vendor_bill_lines
for each row execute function public.recalculate_vendor_bill_totals();

create or replace function public.create_vendor_bill(
    p_organization_id uuid,
    p_partner_id uuid,
    p_issue_date date,
    p_due_date date,
    p_currency_code text,
    p_notes text,
    p_lines jsonb,
    p_purchase_order_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_bill_id uuid;
    v_doc_num text;
    v_line jsonb;
    v_line_number integer := 0;
    v_item_id uuid;
    v_description text;
    v_quantity numeric(14, 3);
    v_unit_price numeric(14, 2);
    v_tax_rate numeric(5, 2);
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin', 'member']::text[]) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then
        raise exception 'Vendor bill must contain at least one line';
    end if;

    v_doc_num := public.next_document_number(p_organization_id, 'vendor_bill', 'BILL');

    insert into public.vendor_bills (
        organization_id, partner_id, purchase_order_id, document_number,
        issue_date, due_date, currency_code, notes, created_by
    )
    values (
        p_organization_id, p_partner_id, p_purchase_order_id, v_doc_num,
        coalesce(p_issue_date, current_date), p_due_date,
        coalesce(nullif(upper(btrim(p_currency_code)), ''), 'USD'),
        nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
    )
    returning id into v_bill_id;

    for v_line in select value from jsonb_array_elements(p_lines)
    loop
        v_line_number := v_line_number + 1;
        v_item_id := nullif(v_line ->> 'item_id', '')::uuid;
        v_description := btrim(coalesce(v_line ->> 'description', ''));
        v_quantity := (v_line ->> 'quantity')::numeric;
        v_unit_price := (v_line ->> 'unit_price')::numeric;
        v_tax_rate := coalesce((v_line ->> 'tax_rate')::numeric, 0);

        if v_description = '' or v_quantity is null or v_quantity <= 0 or v_unit_price is null or v_unit_price < 0 then
            raise exception 'Vendor bill line % has invalid values', v_line_number;
        end if;

        insert into public.vendor_bill_lines (
            organization_id, bill_id, line_number, item_id, description, quantity, unit_price, tax_rate
        )
        values (
            p_organization_id, v_bill_id, v_line_number, v_item_id, v_description, v_quantity, v_unit_price, v_tax_rate
        );
    end loop;

    return v_bill_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Projects, Tasks, Time Entries, Shift Schedule, Activities
-- ---------------------------------------------------------------------------

create table if not exists public.projects (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    code text,
    name text not null check (char_length(btrim(name)) between 1 and 200),
    partner_id uuid,
    manager_employee_id uuid,
    status text not null default 'active'
        check (status in ('planned', 'active', 'on_hold', 'completed', 'cancelled')),
    start_date date,
    end_date date,
    budget numeric(14, 2) not null default 0 check (budget >= 0),
    description text,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    foreign key (partner_id, organization_id)
        references public.partners(id, organization_id) on delete set null,
    foreign key (manager_employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null
);

create trigger projects_touch_updated_at
before update on public.projects
for each row execute function public.touch_updated_at();

create table if not exists public.tasks (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    project_id uuid,
    title text not null check (char_length(btrim(title)) between 1 and 240),
    task_type text not null default 'Task',
    stage text not null default 'backlog'
        check (stage in ('backlog', 'in_progress', 'review', 'done')),
    priority text not null default 'medium'
        check (priority in ('low', 'medium', 'high', 'urgent')),
    assigned_employee_id uuid,
    author_employee_id uuid,
    start_date date not null default current_date,
    deadline date not null default (current_date + 7),
    progress integer not null default 0 check (progress between 0 and 100),
    estimated_hours numeric(8, 2) not null default 0 check (estimated_hours >= 0),
    depends_on_id uuid,
    tags text[] not null default '{}',
    sort_order integer not null default 1,
    description text,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    foreign key (project_id, organization_id)
        references public.projects(id, organization_id) on delete set null,
    foreign key (assigned_employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null,
    foreign key (author_employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null,
    foreign key (depends_on_id, organization_id)
        references public.tasks(id, organization_id) on delete set null
);

create trigger tasks_touch_updated_at
before update on public.tasks
for each row execute function public.touch_updated_at();

create index if not exists tasks_org_stage_idx
    on public.tasks (organization_id, is_active, stage, sort_order);

create table if not exists public.time_entries (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    project_id uuid,
    task_id uuid,
    employee_id uuid not null,
    work_date date not null default current_date,
    hours numeric(6, 2) not null check (hours > 0 and hours <= 24),
    is_billable boolean not null default true,
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (project_id, organization_id)
        references public.projects(id, organization_id) on delete set null,
    foreign key (task_id, organization_id)
        references public.tasks(id, organization_id) on delete set null,
    foreign key (employee_id, organization_id)
        references public.employees(id, organization_id) on delete restrict
);

create trigger time_entries_touch_updated_at
before update on public.time_entries
for each row execute function public.touch_updated_at();

create table if not exists public.shift_templates (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    label text not null check (char_length(btrim(label)) between 1 and 40),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    unique (organization_id, label)
);

create table if not exists public.shifts (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    employee_id uuid,
    project_id uuid,
    shift_date date not null,
    time_interval text not null check (char_length(btrim(time_interval)) between 1 and 40),
    note text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null,
    foreign key (project_id, organization_id)
        references public.projects(id, organization_id) on delete set null
);

create trigger shifts_touch_updated_at
before update on public.shifts
for each row execute function public.touch_updated_at();

create table if not exists public.activities (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    activity_type text not null default 'Call',
    title text not null check (char_length(btrim(title)) between 1 and 200),
    description text,
    due_date date not null default current_date,
    time_period text,
    assigned_employee_id uuid,
    related_name text,
    is_done boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    foreign key (assigned_employee_id, organization_id)
        references public.employees(id, organization_id) on delete set null
);

create trigger activities_touch_updated_at
before update on public.activities
for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security & Grants
-- ---------------------------------------------------------------------------

do $$
declare
    t text;
begin
    foreach t in array array[
        'employees', 'warehouses', 'stock_balances', 'stock_movements',
        'leads', 'sales_orders', 'sales_order_lines',
        'purchase_orders', 'purchase_order_lines',
        'vendor_bills', 'vendor_bill_lines',
        'projects', 'tasks', 'time_entries',
        'shift_templates', 'shifts', 'activities', 'document_counters'
    ]
    loop
        execute format('alter table public.%I enable row level security', t);
    end loop;
end $$;

-- Read policies for all organization members
do $$
declare
    t text;
begin
    foreach t in array array[
        'employees', 'warehouses', 'stock_balances', 'stock_movements',
        'leads', 'sales_orders', 'sales_order_lines',
        'purchase_orders', 'purchase_order_lines',
        'vendor_bills', 'vendor_bill_lines',
        'projects', 'tasks', 'time_entries',
        'shift_templates', 'shifts', 'activities'
    ]
    loop
        execute format(
            'drop policy if exists "members read %1$s" on public.%1$I;
             create policy "members read %1$s" on public.%1$I for select to authenticated
             using (public.is_org_member(organization_id));', t);
    end loop;
end $$;

-- Write policies for standard CRUD tables
do $$
declare
    t text;
begin
    foreach t in array array[
        'employees', 'warehouses', 'leads', 'projects', 'tasks',
        'time_entries', 'shift_templates', 'shifts', 'activities'
    ]
    loop
        execute format(
            'drop policy if exists "members insert %1$s" on public.%1$I;
             create policy "members insert %1$s" on public.%1$I for insert to authenticated
             with check (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]));
             drop policy if exists "members update %1$s" on public.%1$I;
             create policy "members update %1$s" on public.%1$I for update to authenticated
             using (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]))
             with check (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]));
             drop policy if exists "members delete %1$s" on public.%1$I;
             create policy "members delete %1$s" on public.%1$I for delete to authenticated
             using (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]));', t);
    end loop;
end $$;

-- Status update policies for document headers
do $$
declare
    t text;
begin
    foreach t in array array['sales_orders', 'purchase_orders', 'vendor_bills']
    loop
        execute format(
            'drop policy if exists "members update %1$s" on public.%1$I;
             create policy "members update %1$s" on public.%1$I for update to authenticated
             using (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]))
             with check (public.has_org_role(organization_id, array[''owner'', ''admin'', ''member'']::text[]));', t);
    end loop;
end $$;

grant select on public.employees, public.warehouses, public.stock_balances, public.stock_movements,
    public.leads, public.sales_orders, public.sales_order_lines,
    public.purchase_orders, public.purchase_order_lines,
    public.vendor_bills, public.vendor_bill_lines,
    public.projects, public.tasks, public.time_entries,
    public.shift_templates, public.shifts, public.activities to authenticated;

grant insert, update, delete on public.employees, public.warehouses, public.leads,
    public.projects, public.tasks, public.time_entries,
    public.shift_templates, public.shifts, public.activities to authenticated;

grant update (status) on public.sales_orders, public.purchase_orders, public.vendor_bills to authenticated;

revoke all on function public.record_stock_movement(uuid, uuid, uuid, text, numeric, numeric, date, text, text, text) from public, anon;
revoke all on function public.create_sales_order(uuid, uuid, uuid, date, date, text, text, jsonb, uuid) from public, anon;
revoke all on function public.convert_sales_order_to_invoice(uuid) from public, anon;
revoke all on function public.create_purchase_order(uuid, uuid, uuid, date, date, text, text, jsonb) from public, anon;
revoke all on function public.create_vendor_bill(uuid, uuid, date, date, text, text, jsonb, uuid) from public, anon;

grant execute on function public.record_stock_movement(uuid, uuid, uuid, text, numeric, numeric, date, text, text, text) to authenticated;
grant execute on function public.create_sales_order(uuid, uuid, uuid, date, date, text, text, jsonb, uuid) to authenticated;
grant execute on function public.convert_sales_order_to_invoice(uuid) to authenticated;
grant execute on function public.create_purchase_order(uuid, uuid, uuid, date, date, text, text, jsonb) to authenticated;
grant execute on function public.create_vendor_bill(uuid, uuid, date, date, text, text, jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Optional Demo Seeder RPC (only runs when explicitly triggered by a user)
-- ---------------------------------------------------------------------------

create or replace function public.seed_demo_workspace(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_cat_hw uuid;
    v_cat_sw uuid;
    v_cat_srv uuid;
    v_unit_pcs uuid;
    v_unit_hr uuid;
    v_unit_lic uuid;
    v_wh_main uuid;
    v_wh_east uuid;
    v_p_acme uuid;
    v_p_nordic uuid;
    v_p_apex uuid;
    v_p_supply uuid;
    v_item_laptop uuid;
    v_item_license uuid;
    v_item_impl uuid;
    v_item_server uuid;
    v_emp_alice uuid;
    v_emp_bob uuid;
    v_emp_clara uuid;
    v_emp_david uuid;
    v_proj_erp uuid;
    v_proj_cloud uuid;
    v_t1 uuid;
    v_t2 uuid;
    v_t3 uuid;
    v_inv1 uuid;
    v_inv2 uuid;
begin
    if not public.has_org_role(p_organization_id, array['owner', 'admin']::text[]) then
        raise exception 'Only organization owners or admins can load demo data';
    end if;

    if exists (select 1 from public.partners where organization_id = p_organization_id) then
        raise exception 'This organization already contains records';
    end if;

    insert into public.categories (organization_id, name) values (p_organization_id, 'Hardware') returning id into v_cat_hw;
    insert into public.categories (organization_id, name) values (p_organization_id, 'Software') returning id into v_cat_sw;
    insert into public.categories (organization_id, name) values (p_organization_id, 'Services') returning id into v_cat_srv;

    insert into public.units (organization_id, name, abbreviation) values (p_organization_id, 'Pieces', 'pcs') returning id into v_unit_pcs;
    insert into public.units (organization_id, name, abbreviation) values (p_organization_id, 'Hours', 'hr') returning id into v_unit_hr;
    insert into public.units (organization_id, name, abbreviation) values (p_organization_id, 'Licenses', 'lic') returning id into v_unit_lic;

    insert into public.warehouses (organization_id, code, name, address, is_default)
    values (p_organization_id, 'WH-MAIN', 'Main Warehouse', '400 Industrial Pkwy, Austin TX', true)
    returning id into v_wh_main;
    insert into public.warehouses (organization_id, code, name, address, is_default)
    values (p_organization_id, 'WH-EAST', 'East Fulfillment Hub', '12 Harbor Blvd, Boston MA', false)
    returning id into v_wh_east;

    insert into public.partners (organization_id, code, name, kind, email, phone, tax_number, billing_address)
    values (p_organization_id, 'C-001', 'Acme Manufacturing', 'customer', 'billing@acmemfg.example', '+1-555-0101', 'US-94-112233', '100 Factory Rd, Chicago IL')
    returning id into v_p_acme;
    insert into public.partners (organization_id, code, name, kind, email, phone, tax_number, billing_address)
    values (p_organization_id, 'C-002', 'Nordic Logistics Group', 'customer', 'ap@nordic.example', '+1-555-0142', 'US-81-445566', '78 Port Way, Seattle WA')
    returning id into v_p_nordic;
    insert into public.partners (organization_id, code, name, kind, email, phone, tax_number, billing_address)
    values (p_organization_id, 'B-003', 'Apex Cloud Systems', 'both', 'finance@apexcloud.example', '+1-555-0188', 'US-77-998877', '220 Market St, San Francisco CA')
    returning id into v_p_apex;
    insert into public.partners (organization_id, code, name, kind, email, phone, tax_number, billing_address)
    values (p_organization_id, 'S-004', 'Global Components Ltd', 'supplier', 'orders@globalcomp.example', '+1-555-0199', 'US-62-334455', '880 Supply Ave, Newark NJ')
    returning id into v_p_supply;

    insert into public.items (organization_id, sku, name, description, category_id, unit_id, unit_price, stock_quantity)
    values (p_organization_id, 'HW-100', 'Enterprise Workstation Pro', '16-core workstation with 64GB RAM', v_cat_hw, v_unit_pcs, 2450.00, 0)
    returning id into v_item_laptop;
    insert into public.items (organization_id, sku, name, description, category_id, unit_id, unit_price, stock_quantity)
    values (p_organization_id, 'SW-200', 'MyCompany ERP Annual Seat', 'Annual enterprise user license', v_cat_sw, v_unit_lic, 480.00, 0)
    returning id into v_item_license;
    insert into public.items (organization_id, sku, name, description, category_id, unit_id, unit_price, stock_quantity)
    values (p_organization_id, 'SRV-300', 'Implementation & Onboarding', 'Senior consultant engineering hour', v_cat_srv, v_unit_hr, 150.00, 0)
    returning id into v_item_impl;
    insert into public.items (organization_id, sku, name, description, category_id, unit_id, unit_price, stock_quantity)
    values (p_organization_id, 'HW-400', 'Rack Server R750', 'Dual-socket edge compute node', v_cat_hw, v_unit_pcs, 6200.00, 0)
    returning id into v_item_server;

    perform public.record_stock_movement(p_organization_id, v_wh_main, v_item_laptop, 'in', 24, 1850, current_date - 10, 'Opening', 'INIT-01', 'Initial stock');
    perform public.record_stock_movement(p_organization_id, v_wh_main, v_item_server, 'in', 8, 4900, current_date - 10, 'Opening', 'INIT-02', 'Initial stock');
    perform public.record_stock_movement(p_organization_id, v_wh_east, v_item_laptop, 'in', 10, 1850, current_date - 8, 'Transfer', 'INIT-03', 'East hub buffer');

    insert into public.employees (organization_id, full_name, email, phone, job_title, department, hourly_rate)
    values (p_organization_id, 'Alice Bennett', 'alice@mycompany.example', '+1-555-0201', 'Account Executive', 'Sales', 75) returning id into v_emp_alice;
    insert into public.employees (organization_id, full_name, email, phone, job_title, department, hourly_rate)
    values (p_organization_id, 'Bob Martinez', 'bob@mycompany.example', '+1-555-0202', 'Solutions Architect', 'Engineering', 95) returning id into v_emp_bob;
    insert into public.employees (organization_id, full_name, email, phone, job_title, department, hourly_rate)
    values (p_organization_id, 'Clara Chen', 'clara@mycompany.example', '+1-555-0203', 'Project Manager', 'Delivery', 85) returning id into v_emp_clara;
    insert into public.employees (organization_id, full_name, email, phone, job_title, department, hourly_rate)
    values (p_organization_id, 'David Kowalski', 'david@mycompany.example', '+1-555-0204', 'Warehouse Lead', 'Operations', 55) returning id into v_emp_david;

    insert into public.leads (organization_id, title, lead_type, partner_id, customer_name, stage, priority, expected_revenue, probability, expected_closing, assigned_employee_id, source, tags, sort_order, description)
    values
    (p_organization_id, 'Q1 ERP Rollout — 45 Seats', 'Enterprise', v_p_acme, 'Acme Manufacturing', 'proposal', 'high', 36000, 65, current_date + 12, v_emp_alice, 'Referral', array['ERP', 'Priority'], 1, '<p>Full ERP + Warehouse rollout for 3 plants.</p>'),
    (p_organization_id, 'Fleet Terminal Refresh', 'Hardware', v_p_nordic, 'Nordic Logistics Group', 'qualified', 'medium', 24500, 40, current_date + 20, v_emp_alice, 'Inbound', array['Hardware'], 1, '<p>10 workstations and barcode scanners.</p>'),
    (p_organization_id, 'Cloud Migration Phase 2', 'Services', v_p_apex, 'Apex Cloud Systems', 'negotiation', 'urgent', 52000, 80, current_date + 5, v_emp_bob, 'Partner', array['Cloud', 'Retainer'], 1, '<p>Finalizing SLA and milestone schedule.</p>'),
    (p_organization_id, 'Annual Support Renewal', 'Renewal', v_p_acme, 'Acme Manufacturing', 'new', 'low', 12000, 25, current_date + 30, v_emp_clara, 'Existing', array['Support'], 1, '<p>Standard yearly renewal.</p>');

    v_inv1 := public.create_sales_invoice(
        p_organization_id, v_p_acme, current_date - 14, current_date, 'USD',
        'Initial license batch & kickoff',
        jsonb_build_array(
            jsonb_build_object('item_id', v_item_license, 'description', 'MyCompany ERP Annual Seat', 'quantity', 20, 'unit_price', 480, 'tax_rate', 10),
            jsonb_build_object('item_id', v_item_impl, 'description', 'Implementation & Onboarding', 'quantity', 16, 'unit_price', 150, 'tax_rate', 10)
        )
    );
    update public.sales_invoices set status = 'paid' where id = v_inv1;

    v_inv2 := public.create_sales_invoice(
        p_organization_id, v_p_nordic, current_date - 4, current_date + 10, 'USD',
        'Workstation shipment #1',
        jsonb_build_array(
            jsonb_build_object('item_id', v_item_laptop, 'description', 'Enterprise Workstation Pro', 'quantity', 5, 'unit_price', 2450, 'tax_rate', 8)
        )
    );
    update public.sales_invoices set status = 'sent' where id = v_inv2;

    perform public.create_sales_order(
        p_organization_id, v_p_apex, v_wh_main, current_date - 2, current_date + 7, 'USD',
        'Edge rack nodes for Q1 deployment',
        jsonb_build_array(
            jsonb_build_object('item_id', v_item_server, 'description', 'Rack Server R750', 'quantity', 2, 'unit_price', 6200, 'tax_rate', 8)
        )
    );

    perform public.create_purchase_order(
        p_organization_id, v_p_supply, v_wh_main, current_date - 5, current_date + 5, 'USD',
        'Restock workstations',
        jsonb_build_array(
            jsonb_build_object('item_id', v_item_laptop, 'description', 'Enterprise Workstation Pro', 'quantity', 15, 'unit_price', 1850, 'tax_rate', 0)
        )
    );

    insert into public.projects (organization_id, code, name, partner_id, manager_employee_id, status, start_date, end_date, budget, description)
    values (p_organization_id, 'PRJ-01', 'Acme ERP Implementation', v_p_acme, v_emp_clara, 'active', current_date - 10, current_date + 35, 45000, 'End-to-end ERP & inventory go-live')
    returning id into v_proj_erp;
    insert into public.projects (organization_id, code, name, partner_id, manager_employee_id, status, start_date, end_date, budget, description)
    values (p_organization_id, 'PRJ-02', 'Apex Cloud Infrastructure', v_p_apex, v_emp_bob, 'active', current_date - 5, current_date + 25, 32000, 'Cluster setup and automated failover')
    returning id into v_proj_cloud;

    insert into public.tasks (organization_id, project_id, title, task_type, stage, priority, assigned_employee_id, author_employee_id, start_date, deadline, progress, estimated_hours, tags, sort_order, description)
    values (p_organization_id, v_proj_erp, 'Discovery & Chart of Accounts', 'Milestone', 'done', 'high', v_emp_clara, v_emp_clara, current_date - 9, current_date - 2, 100, 16, array['Finance'], 1, '<p>Signed off with controller.</p>')
    returning id into v_t1;
    insert into public.tasks (organization_id, project_id, title, task_type, stage, priority, assigned_employee_id, author_employee_id, start_date, deadline, progress, estimated_hours, depends_on_id, tags, sort_order, description)
    values (p_organization_id, v_proj_erp, 'Warehouse Bin & SKU Import', 'Task', 'in_progress', 'high', v_emp_david, v_emp_clara, current_date - 1, current_date + 6, 55, 24, v_t1, array['Warehouse'], 1, '<p>Importing 1,200 SKUs and bin codes.</p>')
    returning id into v_t2;
    insert into public.tasks (organization_id, project_id, title, task_type, stage, priority, assigned_employee_id, author_employee_id, start_date, deadline, progress, estimated_hours, depends_on_id, tags, sort_order, description)
    values (p_organization_id, v_proj_erp, 'User Acceptance Testing', 'QA', 'backlog', 'medium', v_emp_bob, v_emp_clara, current_date + 7, current_date + 14, 0, 20, v_t2, array['Testing'], 1, '<p>Full order-to-cash dry run.</p>')
    returning id into v_t3;
    insert into public.tasks (organization_id, project_id, title, task_type, stage, priority, assigned_employee_id, author_employee_id, start_date, deadline, progress, estimated_hours, tags, sort_order, description)
    values (p_organization_id, v_proj_cloud, 'Provision Staging Cluster', 'Ops', 'review', 'urgent', v_emp_bob, v_emp_bob, current_date - 3, current_date + 2, 85, 12, array['Infra'], 2, '<p>Ready for security sign-off.</p>');

    insert into public.time_entries (organization_id, project_id, task_id, employee_id, work_date, hours, is_billable, notes)
    values
    (p_organization_id, v_proj_erp, v_t1, v_emp_clara, current_date - 4, 6.5, true, 'Workshop with finance team'),
    (p_organization_id, v_proj_erp, v_t2, v_emp_david, current_date - 1, 7.0, true, 'SKU normalization & import scripts'),
    (p_organization_id, v_proj_cloud, null, v_emp_bob, current_date, 4.5, true, 'Terraform network hardening');

    insert into public.shift_templates (organization_id, label)
    values
    (p_organization_id, '08:00-16:00'),
    (p_organization_id, '09:00-17:00'),
    (p_organization_id, '14:00-22:00');

    insert into public.shifts (organization_id, employee_id, project_id, shift_date, time_interval, note)
    values
    (p_organization_id, v_emp_alice, v_proj_erp, current_date, '09:00-17:00', 'Client demos'),
    (p_organization_id, v_emp_bob, v_proj_cloud, current_date, '09:00-17:00', 'Cluster rollout'),
    (p_organization_id, v_emp_david, v_proj_erp, current_date + 1, '08:00-16:00', 'Warehouse intake');

    insert into public.activities (organization_id, activity_type, title, description, due_date, time_period, assigned_employee_id, related_name, is_done)
    values
    (p_organization_id, 'Call', 'Review proposal pricing with Acme', '<p>Confirm volume tier discount for 45 seats.</p>', current_date, '10:30-11:00', v_emp_alice, 'Acme Manufacturing', false),
    (p_organization_id, 'Meeting', 'Weekly ERP steering committee', '<p>Check bin import progress & UAT readiness.</p>', current_date + 1, '14:00-15:00', v_emp_clara, 'Acme ERP Implementation', false),
    (p_organization_id, 'Email', 'Send updated SLA addendum', '<p>Attached revised uptime guarantees.</p>', current_date - 1, '09:00', v_emp_bob, 'Apex Cloud Systems', false),
    (p_organization_id, 'Demo', 'Warehouse scanner walkthrough', '<p>Completed barcode scan latency check.</p>', current_date - 3, '16:00-17:00', v_emp_david, 'Nordic Logistics Group', true);
end;
$$;

revoke all on function public.seed_demo_workspace(uuid) from public, anon;
grant execute on function public.seed_demo_workspace(uuid) to authenticated;
