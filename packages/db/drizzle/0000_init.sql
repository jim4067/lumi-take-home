CREATE TYPE "public"."doc_type" AS ENUM('invoice', 'lease', 'market_report');--> statement-breakpoint
CREATE TYPE "public"."field_type" AS ENUM('string', 'date', 'money', 'number', 'percent');--> statement-breakpoint
CREATE TYPE "public"."review_action" AS ENUM('approve', 'correct');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('pending', 'approved', 'corrected', 'carried_over');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."version_status" AS ENUM('queued', 'extracting', 'extracted', 'failed', 'superseded');--> statement-breakpoint
CREATE TABLE "blobs" (
	"sha256" text PRIMARY KEY NOT NULL,
	"bytes" "bytea" NOT NULL,
	"size_bytes" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" text NOT NULL,
	"version_no" integer NOT NULL,
	"file_sha256" text NOT NULL,
	"status" "version_status" DEFAULT 'queued' NOT NULL,
	"parsed_text" text,
	"text_sha256" text,
	"attempt" integer DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"last_error" text,
	"base_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"type" "doc_type" NOT NULL,
	"title" text NOT NULL,
	"current_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extracted_values" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"field" text NOT NULL,
	"field_type" "field_type" NOT NULL,
	"value" text,
	"evidence" text,
	"evidence_start" integer,
	"evidence_end" integer,
	"gap_reason" text,
	"review_status" "review_status" DEFAULT 'pending' NOT NULL,
	"previous_value_id" uuid,
	"changed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extracted_values_value_xor_gap" CHECK (("extracted_values"."value" is null) <> ("extracted_values"."gap_reason" is null)),
	CONSTRAINT "extracted_values_evidence_offsets" CHECK (("extracted_values"."evidence_start" is null) = ("extracted_values"."evidence_end" is null)
        and ("extracted_values"."evidence_start" is null or "extracted_values"."evidence_start" < "extracted_values"."evidence_end"))
);
--> statement-breakpoint
CREATE TABLE "extraction_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"doc_type" "doc_type" NOT NULL,
	"text_sha256" text,
	"prompt_hash" text NOT NULL,
	"model" text NOT NULL,
	"prompt" jsonb NOT NULL,
	"raw_response" jsonb,
	"status" "run_status" NOT NULL,
	"error" text,
	"cache_hit_of_run_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"value_id" uuid NOT NULL,
	"action" "review_action" NOT NULL,
	"corrected_value" text,
	"note" text,
	"carried_from_review_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_correction_has_value" CHECK (("reviews"."action" = 'correct') = ("reviews"."corrected_value" is not null))
);
--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_file_sha256_blobs_sha256_fk" FOREIGN KEY ("file_sha256") REFERENCES "public"."blobs"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_base_version_id_document_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_current_version_id_document_versions_id_fk" FOREIGN KEY ("current_version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_previous_value_id_extracted_values_id_fk" FOREIGN KEY ("previous_value_id") REFERENCES "public"."extracted_values"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_cache_hit_of_run_id_extraction_runs_id_fk" FOREIGN KEY ("cache_hit_of_run_id") REFERENCES "public"."extraction_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_value_id_extracted_values_id_fk" FOREIGN KEY ("value_id") REFERENCES "public"."extracted_values"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_carried_from_review_id_reviews_id_fk" FOREIGN KEY ("carried_from_review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_doc_version_uq" ON "document_versions" USING btree ("document_id","version_no");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_doc_file_uq" ON "document_versions" USING btree ("document_id","file_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_one_active_uq" ON "document_versions" USING btree ("document_id") WHERE "document_versions"."status" in ('queued', 'extracting');--> statement-breakpoint
CREATE INDEX "document_versions_status_updated_idx" ON "document_versions" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "document_versions_status_lease_idx" ON "document_versions" USING btree ("status","lease_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "extracted_values_version_field_uq" ON "extracted_values" USING btree ("version_id","field");--> statement-breakpoint
CREATE INDEX "extracted_values_version_status_idx" ON "extracted_values" USING btree ("version_id","review_status");--> statement-breakpoint
CREATE UNIQUE INDEX "extraction_runs_version_attempt_uq" ON "extraction_runs" USING btree ("version_id","attempt");--> statement-breakpoint
CREATE INDEX "extraction_runs_cache_idx" ON "extraction_runs" USING btree ("text_sha256","doc_type","prompt_hash","model") WHERE "extraction_runs"."status" = 'succeeded';--> statement-breakpoint
CREATE INDEX "reviews_value_created_idx" ON "reviews" USING btree ("value_id","created_at" DESC NULLS LAST);