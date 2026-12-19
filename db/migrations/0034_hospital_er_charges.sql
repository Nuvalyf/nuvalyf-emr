CREATE TABLE "app"."er_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid NOT NULL,
	"kind" varchar(15) NOT NULL,
	"description" varchar(300) NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_amount" numeric(12, 2) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"admission_charge_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" varchar(300),
	CONSTRAINT "er_charges_amount_check" CHECK ("app"."er_charges"."amount" = "app"."er_charges"."unit_amount" * "app"."er_charges"."quantity" AND "app"."er_charges"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "app"."er_charges" ADD CONSTRAINT "er_charges_visit_fk" FOREIGN KEY ("clinic_id","er_visit_id") REFERENCES "app"."er_visits"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "er_charges_visit_idx" ON "app"."er_charges" USING btree ("er_visit_id");