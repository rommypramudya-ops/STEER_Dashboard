-- STEER standalone database foundation
-- Development schema only. Do not import real company/customer data yet.

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  customer_code text not null,
  customer_name text,
  unit text,
  address text,
  district text,
  city text,
  province text,
  postal_code text,
  customer_status text,
  master_lat double precision,
  master_lng double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists customers_code_unit_uq
  on customers (customer_code, coalesce(unit, ''));

create table if not exists visits (
  id uuid primary key default gen_random_uuid(),
  visit_id text,
  customer_id uuid references customers(id) on delete set null,
  customer_code text not null,
  unit text,
  visit_date date,
  receivable numeric,
  customer_status text,
  acknowledgement text,
  reason text,
  responsible_position text,
  visit_status text,
  created_by text,
  address text,
  gps_lat double precision,
  gps_lng double precision,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists visits_customer_idx
  on visits (customer_code, unit);

create index if not exists visits_date_idx
  on visits (visit_date);

-- RLS will be designed before real data is connected.
