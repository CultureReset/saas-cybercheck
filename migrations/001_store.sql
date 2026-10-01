CREATE TABLE plugin_app_store_a3cb3f71cc.installs (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  app_id text NOT NULL,
  app_version text NOT NULL,
  name text NOT NULL,
  manifest jsonb NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  granted_permissions jsonb NOT NULL DEFAULT '[]'::jsonb,
  installed_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, app_id)
);

CREATE TABLE plugin_app_store_a3cb3f71cc.records (
  id uuid PRIMARY KEY,
  install_id uuid NOT NULL REFERENCES plugin_app_store_a3cb3f71cc.installs(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  collection text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS records_install_collection_idx
  ON plugin_app_store_a3cb3f71cc.records (install_id, collection, position);
