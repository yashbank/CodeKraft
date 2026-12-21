-- Admin workspace (Tasks): new isolated ws_* tables only. Additive; touches no existing table.
-- See docs/plans/admin-tasks.md.
CREATE TYPE "public"."ws_attachment_kind" AS ENUM('link', 'file');
--> statement-breakpoint
CREATE TYPE "public"."ws_cost_kind" AS ENUM('freelancer', 'ads', 'tools', 'other');
--> statement-breakpoint
CREATE TYPE "public"."ws_discount_type" AS ENUM('amount', 'percent');
--> statement-breakpoint
CREATE TYPE "public"."ws_recurrence" AS ENUM('none', 'weekly', 'monthly');
--> statement-breakpoint
CREATE TYPE "public"."ws_task_priority" AS ENUM('low', 'medium', 'high');
--> statement-breakpoint
CREATE TYPE "public"."ws_task_status" AS ENUM('todo', 'in_progress', 'review', 'done');
--> statement-breakpoint
CREATE TABLE "ws_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid,
	"group_id" uuid,
	"actor_id" uuid,
	"action" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"kind" "ws_attachment_kind" NOT NULL,
	"name" text NOT NULL,
	"ref" text NOT NULL,
	"size_bytes" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_checklist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"text" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"mentions" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"label" text NOT NULL,
	"kind" "ws_cost_kind" DEFAULT 'other' NOT NULL,
	"amount_minor" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"task_id" uuid,
	"group_id" uuid,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT 'chart-1' NOT NULL,
	"client_name" text,
	"client_contact" text,
	"client_notes" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ws_reads" (
	"user_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ws_reads_user_id_task_id_pk" PRIMARY KEY("user_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "ws_splits" (
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"bps" integer NOT NULL,
	CONSTRAINT "ws_splits_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "ws_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"status" "ws_task_status" DEFAULT 'todo' NOT NULL,
	"priority" "ws_task_priority" DEFAULT 'medium' NOT NULL,
	"assignee_id" uuid,
	"due_date" date,
	"position" integer DEFAULT 0 NOT NULL,
	"recurrence" "ws_recurrence" DEFAULT 'none' NOT NULL,
	"recurred_at" timestamp with time zone,
	"currency" char(3) DEFAULT 'INR' NOT NULL,
	"proposed_minor" bigint,
	"discount_type" "ws_discount_type" DEFAULT 'amount' NOT NULL,
	"discount_value" bigint DEFAULT 0 NOT NULL,
	"accepted_minor" bigint,
	"advance_minor" bigint DEFAULT 0 NOT NULL,
	"paid_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ws_activity" ADD CONSTRAINT "ws_activity_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_activity" ADD CONSTRAINT "ws_activity_group_id_ws_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."ws_groups"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_activity" ADD CONSTRAINT "ws_activity_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_attachments" ADD CONSTRAINT "ws_attachments_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_attachments" ADD CONSTRAINT "ws_attachments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_checklist" ADD CONSTRAINT "ws_checklist_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_comments" ADD CONSTRAINT "ws_comments_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_comments" ADD CONSTRAINT "ws_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_costs" ADD CONSTRAINT "ws_costs_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_groups" ADD CONSTRAINT "ws_groups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_reads" ADD CONSTRAINT "ws_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_reads" ADD CONSTRAINT "ws_reads_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_splits" ADD CONSTRAINT "ws_splits_task_id_ws_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."ws_tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_splits" ADD CONSTRAINT "ws_splits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_group_id_ws_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."ws_groups"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ws_tasks" ADD CONSTRAINT "ws_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "ws_activity_task_created_idx" ON "ws_activity" USING btree ("task_id","created_at");
--> statement-breakpoint
CREATE INDEX "ws_attachments_task_idx" ON "ws_attachments" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX "ws_checklist_task_idx" ON "ws_checklist" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX "ws_comments_task_created_idx" ON "ws_comments" USING btree ("task_id","created_at");
--> statement-breakpoint
CREATE INDEX "ws_costs_task_idx" ON "ws_costs" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX "ws_events_created_idx" ON "ws_events" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "ws_groups_archived_idx" ON "ws_groups" USING btree ("archived_at");
--> statement-breakpoint
CREATE INDEX "ws_tasks_group_idx" ON "ws_tasks" USING btree ("group_id");
--> statement-breakpoint
CREATE INDEX "ws_tasks_status_pos_idx" ON "ws_tasks" USING btree ("status","position");
--> statement-breakpoint
CREATE INDEX "ws_tasks_assignee_idx" ON "ws_tasks" USING btree ("assignee_id");
--> statement-breakpoint
CREATE INDEX "ws_tasks_due_idx" ON "ws_tasks" USING btree ("due_date");
