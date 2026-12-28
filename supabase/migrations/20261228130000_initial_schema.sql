create table public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(btrim(name)) between 2 and 120),
    created_by uuid not null references auth.users(id) on delete restrict,
    created_at timestamptz not null default now()
);

create table public.organization_memberships (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    role text not null default 'member' check (role in ('owner', 'admin', 'member')),
    created_at timestamptz not null default now(),
    primary key (organization_id, user_id)
);

create or replace function public.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.organization_memberships membership
        where membership.organization_id = p_organization_id
          and membership.user_id = auth.uid()
    );
$$;

create or replace function public.has_org_role(p_organization_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.organization_memberships membership
        where membership.organization_id = p_organization_id
          and membership.user_id = auth.uid()
          and membership.role = any (p_roles)
    );
$$;

create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_organization_id uuid;
begin
    if auth.uid() is null then
        raise exception 'Authentication is required';
    end if;

    if p_name is null or char_length(btrim(p_name)) not between 2 and 120 then
        raise exception 'Organization name must contain 2 to 120 characters';
    end if;

    insert into public.organizations (name, created_by)
    values (btrim(p_name), auth.uid())
    returning id into v_organization_id;

    insert into public.organization_memberships (organization_id, user_id, role)
    values (v_organization_id, auth.uid(), 'owner');

    return v_organization_id;
end;
$$;

create table public.partners (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    code text,
    name text not null check (char_length(btrim(name)) between 1 and 200),
    kind text not null default 'customer' check (kind in ('customer', 'supplier', 'both')),
    email text,
    phone text,
    tax_number text,
    billing_address text,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, code)
);

create table public.categories (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    name text not null check (char_length(btrim(name)) between 1 and 120),
    parent_id uuid,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, name),
    foreign key (parent_id, organization_id)
        references public.categories(id, organization_id) on delete restrict
);

create table public.units (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    name text not null check (char_length(btrim(name)) between 1 and 80),
    abbreviation text not null check (char_length(btrim(abbreviation)) between 1 and 12),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, name),
    unique (organization_id, abbreviation)
);

create table public.items (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    sku text not null check (char_length(btrim(sku)) between 1 and 80),
    name text not null check (char_length(btrim(name)) between 1 and 200),
    description text,
    category_id uuid,
    unit_id uuid,
    unit_price numeric(14, 2) not null default 0 check (unit_price >= 0),
    stock_quantity numeric(14, 3) not null default 0 check (stock_quantity >= 0),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id),
    unique (organization_id, sku),
    foreign key (category_id, organization_id)
        references public.categories(id, organization_id) on delete restrict,
    foreign key (unit_id, organization_id)
        references public.units(id, organization_id) on delete restrict
);

create table public.sales_invoices (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    partner_id uuid not null,
    document_number text not null,
    issue_date date not null default current_date,
    due_date date,
    currency_code text not null default 'USD'
        check (currency_code ~ '^[A-Z]{3}$'),
    status text not null default 'draft'
        check (status in ('draft', 'sent', 'paid', 'cancelled')),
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
    check (due_date is null or due_date >= issue_date)
);

create table public.sales_invoice_lines (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    invoice_id uuid not null,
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
    unique (invoice_id, line_number),
    foreign key (invoice_id, organization_id)
        references public.sales_invoices(id, organization_id) on delete restrict,
    foreign key (item_id, organization_id)
        references public.items(id, organization_id) on delete restrict
);

create table public.invoice_counters (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    last_number bigint not null default 0 check (last_number >= 0)
);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

create trigger partners_touch_updated_at
before update on public.partners
for each row execute function public.touch_updated_at();

create trigger categories_touch_updated_at
before update on public.categories
for each row execute function public.touch_updated_at();

create trigger units_touch_updated_at
before update on public.units
for each row execute function public.touch_updated_at();

create trigger items_touch_updated_at
before update on public.items
for each row execute function public.touch_updated_at();

create trigger sales_invoices_touch_updated_at
before update on public.sales_invoices
for each row execute function public.touch_updated_at();

create or replace function public.recalculate_sales_invoice_totals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_invoice_id uuid;
    v_organization_id uuid;
    v_subtotal numeric(14, 2);
    v_tax_total numeric(14, 2);
begin
    v_invoice_id := coalesce(new.invoice_id, old.invoice_id);
    v_organization_id := coalesce(new.organization_id, old.organization_id);

    select coalesce(sum(line.line_subtotal), 0),
           coalesce(sum(line.tax_amount), 0)
    into v_subtotal, v_tax_total
    from public.sales_invoice_lines line
    where line.invoice_id = v_invoice_id
      and line.organization_id = v_organization_id;

    update public.sales_invoices
    set subtotal = v_subtotal,
        tax_total = v_tax_total,
        total = v_subtotal + v_tax_total
    where id = v_invoice_id
      and organization_id = v_organization_id;

    return null;
end;
$$;

create trigger sales_invoice_lines_recalculate_totals
after insert or delete on public.sales_invoice_lines
for each row execute function public.recalculate_sales_invoice_totals();

create or replace function public.create_sales_invoice(
    p_organization_id uuid,
    p_partner_id uuid,
    p_issue_date date,
    p_due_date date,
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
    v_invoice_id uuid;
    v_document_number text;
    v_invoice_number bigint;
    v_line jsonb;
    v_line_number integer := 0;
    v_item_id uuid;
    v_description text;
    v_quantity numeric(14, 3);
    v_unit_price numeric(14, 2);
    v_tax_rate numeric(5, 2);
begin
    if not public.has_org_role(
        p_organization_id,
        array['owner', 'admin', 'member']::text[]
    ) then
        raise exception 'You are not a member of this organization';
    end if;

    if p_issue_date is null
       or (p_due_date is not null and p_due_date < p_issue_date) then
        raise exception 'Invoice dates are invalid';
    end if;

    if p_currency_code is null or p_currency_code !~ '^[A-Z]{3}$' then
        raise exception 'Currency must be a 3-letter uppercase code';
    end if;

    if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
        raise exception 'Invoice lines must be a JSON array';
    end if;

    if jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 100 then
        raise exception 'Invoice must contain between 1 and 100 lines';
    end if;

    if not exists (
        select 1
        from public.partners partner
        where partner.id = p_partner_id
          and partner.organization_id = p_organization_id
          and partner.kind in ('customer', 'both')
          and partner.is_active
    ) then
        raise exception 'Customer is missing, inactive, or outside this organization';
    end if;

    insert into public.invoice_counters as counters (organization_id, last_number)
    values (p_organization_id, 1)
    on conflict (organization_id)
    do update set last_number = counters.last_number + 1
    returning last_number into v_invoice_number;

    v_document_number := 'INV-' || case
        when v_invoice_number < 1000000 then lpad(v_invoice_number::text, 6, '0')
        else v_invoice_number::text
    end;

    insert into public.sales_invoices (
        organization_id,
        partner_id,
        document_number,
        issue_date,
        due_date,
        currency_code,
        notes,
        created_by
    )
    values (
        p_organization_id,
        p_partner_id,
        v_document_number,
        p_issue_date,
        p_due_date,
        p_currency_code,
        nullif(btrim(coalesce(p_notes, '')), ''),
        auth.uid()
    )
    returning id into v_invoice_id;

    for v_line in select value from jsonb_array_elements(p_lines)
    loop
        v_line_number := v_line_number + 1;
        v_item_id := nullif(v_line ->> 'item_id', '')::uuid;
        v_description := btrim(coalesce(v_line ->> 'description', ''));
        v_quantity := (v_line ->> 'quantity')::numeric;
        v_unit_price := (v_line ->> 'unit_price')::numeric;
        v_tax_rate := coalesce((v_line ->> 'tax_rate')::numeric, 0);

        if v_description = ''
           or v_quantity is null
           or v_quantity <= 0
           or v_unit_price is null
           or v_unit_price < 0
           or v_tax_rate < 0
           or v_tax_rate > 100 then
            raise exception 'Invoice line % has invalid values', v_line_number;
        end if;

        if v_item_id is not null and not exists (
            select 1
            from public.items item
            where item.id = v_item_id
              and item.organization_id = p_organization_id
              and item.is_active
        ) then
            raise exception 'Invoice line % references an unavailable item', v_line_number;
        end if;

        insert into public.sales_invoice_lines (
            organization_id,
            invoice_id,
            line_number,
            item_id,
            description,
            quantity,
            unit_price,
            tax_rate
        )
        values (
            p_organization_id,
            v_invoice_id,
            v_line_number,
            v_item_id,
            v_description,
            v_quantity,
            v_unit_price,
            v_tax_rate
        );
    end loop;

    return v_invoice_id;
end;
$$;

create index partners_org_active_idx on public.partners (organization_id, is_active, name);
create index items_org_active_idx on public.items (organization_id, is_active, name);
create index sales_invoices_org_issue_date_idx on public.sales_invoices (organization_id, issue_date desc);
create index sales_invoices_org_status_idx on public.sales_invoices (organization_id, status);
create index sales_invoice_lines_invoice_idx on public.sales_invoice_lines (organization_id, invoice_id);

alter table public.organizations enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.partners enable row level security;
alter table public.categories enable row level security;
alter table public.units enable row level security;
alter table public.items enable row level security;
alter table public.sales_invoices enable row level security;
alter table public.sales_invoice_lines enable row level security;
alter table public.invoice_counters enable row level security;

create policy "organization members can read their organizations"
on public.organizations for select to authenticated
using (public.is_org_member(id));

create policy "users can read their memberships"
on public.organization_memberships for select to authenticated
using (user_id = auth.uid() or public.is_org_member(organization_id));

create policy "members can read partners"
on public.partners for select to authenticated
using (public.is_org_member(organization_id));
create policy "members can insert partners"
on public.partners for insert to authenticated
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));
create policy "members can update partners"
on public.partners for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]))
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));

create policy "members can read categories"
on public.categories for select to authenticated
using (public.is_org_member(organization_id));
create policy "members can insert categories"
on public.categories for insert to authenticated
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));
create policy "members can update categories"
on public.categories for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]))
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));

create policy "members can read units"
on public.units for select to authenticated
using (public.is_org_member(organization_id));
create policy "members can insert units"
on public.units for insert to authenticated
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));
create policy "members can update units"
on public.units for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]))
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));

create policy "members can read items"
on public.items for select to authenticated
using (public.is_org_member(organization_id));
create policy "members can insert items"
on public.items for insert to authenticated
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));
create policy "members can update items"
on public.items for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]))
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));

create policy "members can read sales invoices"
on public.sales_invoices for select to authenticated
using (public.is_org_member(organization_id));
create policy "members can update sales invoices"
on public.sales_invoices for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]))
with check (public.has_org_role(organization_id, array['owner', 'admin', 'member']::text[]));

create policy "members can read sales invoice lines"
on public.sales_invoice_lines for select to authenticated
using (public.is_org_member(organization_id));

grant select on public.organizations, public.organization_memberships to authenticated;
grant select on public.partners, public.categories, public.units, public.items to authenticated;
grant insert (organization_id, code, name, kind, email, phone, tax_number, billing_address, is_active)
    on public.partners to authenticated;
grant update (code, name, kind, email, phone, tax_number, billing_address, is_active)
    on public.partners to authenticated;
grant insert (organization_id, name, parent_id, is_active)
    on public.categories to authenticated;
grant update (name, parent_id, is_active)
    on public.categories to authenticated;
grant insert (organization_id, name, abbreviation, is_active)
    on public.units to authenticated;
grant update (name, abbreviation, is_active)
    on public.units to authenticated;
grant insert (organization_id, sku, name, description, category_id, unit_id, unit_price, stock_quantity, is_active)
    on public.items to authenticated;
grant update (sku, name, description, category_id, unit_id, unit_price, stock_quantity, is_active)
    on public.items to authenticated;
grant select on public.sales_invoices, public.sales_invoice_lines to authenticated;
grant update (status) on public.sales_invoices to authenticated;

revoke all on public.invoice_counters from anon, authenticated;
revoke all on function public.create_organization(text) from public, anon;
revoke all on function public.create_sales_invoice(uuid, uuid, date, date, text, text, jsonb) from public, anon;
revoke all on function public.is_org_member(uuid) from public, anon;
revoke all on function public.has_org_role(uuid, text[]) from public, anon;

grant execute on function public.create_organization(text) to authenticated;
grant execute on function public.create_sales_invoice(uuid, uuid, date, date, text, text, jsonb) to authenticated;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.has_org_role(uuid, text[]) to authenticated;
