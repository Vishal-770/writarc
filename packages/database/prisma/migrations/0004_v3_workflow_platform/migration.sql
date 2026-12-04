-- Stage A V3 Workflow Platform additive migration

-- AlterTable: versions (allow ordinary workflows without vault policy)
ALTER TABLE "versions"
  ALTER COLUMN "policy" DROP NOT NULL,
  ALTER COLUMN "policy_abi_hex" DROP NOT NULL,
  ALTER COLUMN "policy_hash" DROP NOT NULL,
  ALTER COLUMN "manifest" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "graph_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "plan_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "protected_profile" TEXT NOT NULL DEFAULT 'FINANCIAL_V1',
  ADD COLUMN IF NOT EXISTS "frozen_refs" JSONB;

-- AlterTable: runs (allow ordinary workflows without financial deployment)
ALTER TABLE "runs"
  ALTER COLUMN "deployment_id" DROP NOT NULL,
  ALTER COLUMN "chain_run_id" DROP NOT NULL,
  ALTER COLUMN "caller_agent_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "version_id" UUID,
  ADD COLUMN IF NOT EXISTS "activation_id" UUID,
  ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'LIVE',
  ADD COLUMN IF NOT EXISTS "trigger_kind" TEXT,
  ADD COLUMN IF NOT EXISTS "initiated_by" TEXT,
  ADD COLUMN IF NOT EXISTS "output" JSONB,
  ADD COLUMN IF NOT EXISTS "error" JSONB;

-- AlterTable: node_runs
ALTER TABLE "node_runs"
  ADD COLUMN IF NOT EXISTS "kind_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "output_ports" JSONB;

-- CreateTable: compiler_artifacts
CREATE TABLE "compiler_artifacts" (
  "id" UUID NOT NULL,
  "version_id" UUID NOT NULL,
  "artifact_type" TEXT NOT NULL,
  "content" JSONB NOT NULL,
  "content_hash" TEXT NOT NULL,
  "compiler_version" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "compiler_artifacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "compiler_artifacts_version_id_artifact_type_key" ON "compiler_artifacts"("version_id", "artifact_type");

ALTER TABLE "compiler_artifacts"
  ADD CONSTRAINT "compiler_artifacts_version_id_fkey"
  FOREIGN KEY ("version_id") REFERENCES "versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: activations
CREATE TABLE "activations" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL,
  "version_id" UUID NOT NULL,
  "trigger_kind" TEXT NOT NULL,
  "trigger_config" JSONB NOT NULL,
  "deployment_id" UUID,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "start_block" BIGINT,
  "cursor_block" BIGINT,
  "cursor_hash" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "activations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "activations_workspace_id_enabled_idx" ON "activations"("workspace_id", "enabled");

ALTER TABLE "activations"
  ADD CONSTRAINT "activations_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "activations"
  ADD CONSTRAINT "activations_version_id_fkey"
  FOREIGN KEY ("version_id") REFERENCES "versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "activations"
  ADD CONSTRAINT "activations_deployment_id_fkey"
  FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Foreign keys on runs for version_id / activation_id
ALTER TABLE "runs"
  ADD CONSTRAINT "runs_version_id_fkey"
  FOREIGN KEY ("version_id") REFERENCES "versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "runs"
  ADD CONSTRAINT "runs_activation_id_fkey"
  FOREIGN KEY ("activation_id") REFERENCES "activations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: invocations
CREATE TABLE "invocations" (
  "id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL,
  "activation_id" UUID NOT NULL,
  "caller_identity" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "input_hash" TEXT NOT NULL,
  "run_id" UUID NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'LIVE',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invocations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invocations_activation_id_caller_identity_idempotency_key_key"
  ON "invocations"("activation_id", "caller_identity", "idempotency_key");

ALTER TABLE "invocations"
  ADD CONSTRAINT "invocations_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invocations"
  ADD CONSTRAINT "invocations_activation_id_fkey"
  FOREIGN KEY ("activation_id") REFERENCES "activations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invocations"
  ADD CONSTRAINT "invocations_run_id_fkey"
  FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: node_attempts
CREATE TABLE "node_attempts" (
  "id" UUID NOT NULL,
  "node_run_id" UUID NOT NULL,
  "attempt_no" INTEGER NOT NULL,
  "fence" BIGINT NOT NULL DEFAULT 0,
  "input_hash" TEXT,
  "output_hash" TEXT,
  "input_data" JSONB,
  "output_data" JSONB,
  "status" TEXT NOT NULL,
  "error_code" TEXT,
  "error_message" TEXT,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ended_at" TIMESTAMPTZ(6),
  CONSTRAINT "node_attempts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "node_attempts_node_run_id_attempt_no_key"
  ON "node_attempts"("node_run_id", "attempt_no");

ALTER TABLE "node_attempts"
  ADD CONSTRAINT "node_attempts_node_run_id_fkey"
  FOREIGN KEY ("node_run_id") REFERENCES "node_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: edge_states
CREATE TABLE "edge_states" (
  "id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "edge_id" TEXT NOT NULL,
  "from_node_id" TEXT NOT NULL,
  "from_port" TEXT NOT NULL,
  "to_node_id" TEXT NOT NULL,
  "to_port" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'UNKNOWN',
  "payload" JSONB,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "edge_states_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "edge_states_run_id_edge_id_key"
  ON "edge_states"("run_id", "edge_id");

ALTER TABLE "edge_states"
  ADD CONSTRAINT "edge_states_run_id_fkey"
  FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
