CREATE TABLE "app"."admission_details" (
	"admission_id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid NOT NULL,
	"request_id" uuid,
	"er_visit_id" uuid,
	"admission_type" varchar(15) DEFAULT 'planned' NOT NULL,
	"stage" varchar(20) DEFAULT 'awaiting_arrival' NOT NULL,
	"speciality" varchar(60),
	"diagnosis" varchar(300),
	"icd_code" varchar(12),
	"care_team" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_mlc" boolean DEFAULT false NOT NULL,
	"isolation_type" varchar(15),
	"fall_risk" boolean DEFAULT false NOT NULL,
	"is_critical" boolean DEFAULT false NOT NULL,
	"payer_type" varchar(15) DEFAULT 'self' NOT NULL,
	"payer_id" uuid,
	"policy_number" varchar(80),
	"preauth_reference" varchar(80),
	"id_proof_type" varchar(20),
	"id_proof_number" varchar(40),
	"abha" varchar(20),
	"attendant_relation" varchar(15),
	"attendant_pass" varchar(20),
	"consents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"backdate_reason" varchar(300),
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"arrival" jsonb,
	"planned_discharge_date" date,
	"discharge_type" varchar(15),
	"discharge_ordered_at" timestamp with time zone,
	"discharge_ordered_by" uuid,
	"bill_status" varchar(20) DEFAULT 'open' NOT NULL,
	"bill_frozen_at" timestamp with time zone,
	"bill_finalised_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"gate_pass" varchar(20),
	"closed_at" timestamp with time zone,
	"cancel_reason" varchar(300),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_details_stage_check" CHECK ("app"."admission_details"."stage" IN ('awaiting_arrival', 'in_ward', 'discharge_planned', 'discharge_ordered', 'discharged', 'closed', 'cancelled')),
	CONSTRAINT "admission_details_bill_check" CHECK ("app"."admission_details"."bill_status" IN ('open', 'interim', 'frozen', 'finalised', 'credit_approved', 'cancelled', 'reopened'))
);
--> statement-breakpoint
CREATE TABLE "app"."admission_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"number" varchar(30) NOT NULL,
	"patient_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_type" varchar(15) NOT NULL,
	"reason" varchar(500) NOT NULL,
	"diagnosis" varchar(300),
	"icd_code" varchar(12),
	"doctor_id" uuid NOT NULL,
	"speciality" varchar(60) NOT NULL,
	"ward_type" varchar(40) NOT NULL,
	"category_id" uuid,
	"priority" varchar(10) DEFAULT 'routine' NOT NULL,
	"needs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"isolation_type" varchar(15),
	"expected_date" date,
	"expected_days" integer,
	"payer_type" varchar(15) DEFAULT 'self' NOT NULL,
	"payer_id" uuid,
	"payer_status" varchar(20) DEFAULT 'none' NOT NULL,
	"status" varchar(15) DEFAULT 'draft' NOT NULL,
	"bed_id" uuid,
	"reserved_until" timestamp with time zone,
	"waitlisted" boolean DEFAULT false NOT NULL,
	"mismatch" jsonb,
	"estimate" jsonb,
	"estimate_accepted_at" timestamp with time zone,
	"cancel_reason" varchar(300),
	"admission_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admission_requests_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "admission_requests_status_check" CHECK ("app"."admission_requests"."status" IN ('draft', 'requested', 'awaiting_bed', 'bed_reserved', 'admitted', 'cancelled', 'no_show')),
	CONSTRAINT "admission_requests_type_check" CHECK ("app"."admission_requests"."admission_type" IN ('emergency', 'planned', 'day_care', 'maternity', 'newborn', 'transfer_in')),
	CONSTRAINT "admission_requests_priority_check" CHECK ("app"."admission_requests"."priority" IN ('immediate', 'urgent', 'routine')),
	CONSTRAINT "admission_requests_payer_check" CHECK ("app"."admission_requests"."payer_type" IN ('self', 'insurance', 'government', 'corporate')),
	CONSTRAINT "admission_requests_planned_check" CHECK ("app"."admission_requests"."admission_type" <> 'planned' OR "app"."admission_requests"."status" = 'draft' OR ("app"."admission_requests"."expected_date" IS NOT NULL AND "app"."admission_requests"."expected_days" IS NOT NULL)),
	CONSTRAINT "admission_requests_cancel_check" CHECK ("app"."admission_requests"."status" NOT IN ('cancelled', 'no_show') OR "app"."admission_requests"."cancel_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."approval_delegations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"delegate_id" uuid NOT NULL,
	"amount_limit" numeric(12, 2) NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"kind" varchar(20) NOT NULL,
	"subject_type" varchar(20) NOT NULL,
	"subject_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"amount" numeric(12, 2),
	"reason" varchar(300) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" varchar(300),
	CONSTRAINT "approvals_status_check" CHECK ("app"."approvals"."status" IN ('pending', 'approved', 'rejected', 'expired')),
	CONSTRAINT "approvals_kind_check" CHECK ("app"."approvals"."kind" IN ('discount', 'refund', 'bill_reopen', 'charge_cancel', 'unpaid_discharge', 'bed_mismatch', 'stock_writeoff', 'count_adjustment'))
);
--> statement-breakpoint
CREATE TABLE "app"."bed_details" (
	"bed_id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid NOT NULL,
	"location_id" uuid,
	"adjustment" varchar(15),
	"function_count" integer,
	"care_setting" varchar(20),
	"features" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mattress" varchar(20),
	"status" varchar(20) DEFAULT 'vacant_ready' NOT NULL,
	"status_reason" varchar(300),
	"status_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reserved_for" uuid,
	"reserved_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bed_details_status_check" CHECK ("app"."bed_details"."status" IN ('vacant_ready', 'reserved', 'occupied', 'discharge_planned', 'cleaning', 'blocked', 'retired')),
	CONSTRAINT "bed_details_reserved_check" CHECK ("app"."bed_details"."status" <> 'reserved' OR "app"."bed_details"."reserved_for" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."bed_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"admission_id" uuid NOT NULL,
	"transfer_type" varchar(15) NOT NULL,
	"reason" varchar(30) NOT NULL,
	"note" varchar(500),
	"ward_type" varchar(40),
	"priority" varchar(10) DEFAULT 'routine' NOT NULL,
	"status" varchar(15) DEFAULT 'requested' NOT NULL,
	"from_bed_id" uuid,
	"to_bed_id" uuid,
	"hold_old_bed" boolean DEFAULT false NOT NULL,
	"tier_consent_at" timestamp with time zone,
	"handover" jsonb,
	"escort" jsonb,
	"destination" jsonb,
	"status_reason" varchar(300),
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"moved_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bed_transfers_status_check" CHECK ("app"."bed_transfers"."status" IN ('requested', 'bed_reserved', 'ready_to_move', 'in_transit', 'completed', 'rejected', 'cancelled', 'sent_out')),
	CONSTRAINT "bed_transfers_type_check" CHECK ("app"."bed_transfers"."transfer_type" IN ('step_up', 'step_down', 'ward_change', 'temporary', 'inter_branch', 'external')),
	CONSTRAINT "bed_transfers_reason_check" CHECK ("app"."bed_transfers"."status" NOT IN ('rejected', 'cancelled') OR "app"."bed_transfers"."status_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."care_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"risk" varchar(20),
	"goal" varchar(300) NOT NULL,
	"interventions" text,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"reviewed_at" timestamp with time zone,
	"review_note" varchar(300),
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_plan_items_context_check" CHECK ("app"."care_plan_items"."er_visit_id" IS NOT NULL OR "app"."care_plan_items"."admission_id" IS NOT NULL),
	CONSTRAINT "care_plan_items_status_check" CHECK ("app"."care_plan_items"."status" IN ('open', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "app"."clinical_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"source" varchar(15) NOT NULL,
	"severity" varchar(10) DEFAULT 'high' NOT NULL,
	"message" varchar(300) NOT NULL,
	"status" varchar(15) DEFAULT 'new' NOT NULL,
	"escalated_at" timestamp with time zone,
	"action_note" varchar(300),
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_alerts_context_check" CHECK ("app"."clinical_alerts"."er_visit_id" IS NOT NULL OR "app"."clinical_alerts"."admission_id" IS NOT NULL),
	CONSTRAINT "clinical_alerts_status_check" CHECK ("app"."clinical_alerts"."status" IN ('new', 'acknowledged', 'action_taken', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "app"."clinical_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"note_type" varchar(20) NOT NULL,
	"body" text NOT NULL,
	"status" varchar(10) DEFAULT 'draft' NOT NULL,
	"addendum_to" uuid,
	"author_id" uuid NOT NULL,
	"signed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_notes_context_check" CHECK ("app"."clinical_notes"."er_visit_id" IS NOT NULL OR "app"."clinical_notes"."admission_id" IS NOT NULL),
	CONSTRAINT "clinical_notes_status_check" CHECK ("app"."clinical_notes"."status" IN ('draft', 'signed')),
	CONSTRAINT "clinical_notes_type_check" CHECK ("app"."clinical_notes"."note_type" IN ('doctor', 'nursing', 'diet', 'physio', 'procedure', 'addendum', 'handover'))
);
--> statement-breakpoint
CREATE TABLE "app"."clinical_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"order_type" varchar(15) NOT NULL,
	"item" varchar(200) NOT NULL,
	"dose" varchar(60),
	"route" varchar(15),
	"frequency" varchar(15),
	"every_hours" integer,
	"duration_days" integer,
	"instructions" varchar(500),
	"is_high_alert" boolean DEFAULT false NOT NULL,
	"is_verbal" boolean DEFAULT false NOT NULL,
	"order_set" varchar(40),
	"status" varchar(20) DEFAULT 'ordered' NOT NULL,
	"status_reason" varchar(300),
	"override_reason" varchar(300),
	"ordered_by" uuid NOT NULL,
	"ordered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"countersigned_by" uuid,
	"countersigned_at" timestamp with time zone,
	"acknowledged_by" uuid,
	"completed_at" timestamp with time zone,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_orders_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "clinical_orders_context_check" CHECK ("app"."clinical_orders"."er_visit_id" IS NOT NULL OR "app"."clinical_orders"."admission_id" IS NOT NULL),
	CONSTRAINT "clinical_orders_status_check" CHECK ("app"."clinical_orders"."status" IN ('draft', 'ordered', 'acknowledged', 'in_progress', 'completed', 'on_hold', 'cancelled', 'discontinued', 'pending_countersign')),
	CONSTRAINT "clinical_orders_type_check" CHECK ("app"."clinical_orders"."order_type" IN ('medicine', 'lab', 'imaging', 'procedure', 'diet', 'physio', 'blood', 'nursing', 'fluid'))
);
--> statement-breakpoint
CREATE TABLE "app"."crash_cart_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"cart_id" uuid NOT NULL,
	"kind" varchar(15) NOT NULL,
	"seal_intact" boolean,
	"seal_number" varchar(40),
	"note" varchar(300),
	"checked_by" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."crash_carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"location_id" uuid,
	"seal_number" varchar(40),
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'ready' NOT NULL,
	"last_check_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crash_carts_status_check" CHECK ("app"."crash_carts"."status" IN ('ready', 'seal_broken', 'restock_required'))
);
--> statement-breakpoint
CREATE TABLE "app"."discharge_clearances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"admission_id" uuid NOT NULL,
	"department" varchar(15) NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"note" varchar(300),
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discharge_clearances_status_check" CHECK ("app"."discharge_clearances"."status" IN ('pending', 'cleared', 'issue', 'not_needed')),
	CONSTRAINT "discharge_clearances_dept_check" CHECK ("app"."discharge_clearances"."department" IN ('nursing', 'pharmacy', 'lab', 'billing', 'insurance', 'doctor'))
);
--> statement-breakpoint
CREATE TABLE "app"."emergency_code_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"code_key" varchar(40) NOT NULL,
	"code_name" varchar(80) NOT NULL,
	"location" varchar(200) NOT NULL,
	"status" varchar(15) DEFAULT 'raised' NOT NULL,
	"responses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"actions" text,
	"close_reason" varchar(300),
	"raised_by" uuid NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"er_visit_id" uuid,
	"admission_id" uuid,
	CONSTRAINT "emergency_code_events_status_check" CHECK ("app"."emergency_code_events"."status" IN ('raised', 'acknowledged', 'closed', 'false_alarm')),
	CONSTRAINT "emergency_code_events_close_check" CHECK ("app"."emergency_code_events"."status" <> 'false_alarm' OR "app"."emergency_code_events"."close_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."er_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"number" varchar(30) NOT NULL,
	"patient_id" uuid,
	"temp_name" varchar(120),
	"is_unknown" boolean DEFAULT false NOT NULL,
	"approx_age" integer,
	"sex" varchar(10),
	"arrival_mode" varchar(30) NOT NULL,
	"brought_by" varchar(200),
	"arrived_at" timestamp with time zone NOT NULL,
	"mass_casualty_tag" varchar(20),
	"status" varchar(25) DEFAULT 'arrived' NOT NULL,
	"complaint" varchar(200),
	"triage_level" integer,
	"triage" jsonb,
	"triaged_at" timestamp with time zone,
	"triaged_by" uuid,
	"retriage_due_at" timestamp with time zone,
	"zone" varchar(20),
	"bay" varchar(20),
	"doctor_id" uuid,
	"nurse_id" uuid,
	"assessment" jsonb,
	"assessed_at" timestamp with time zone,
	"observation" jsonb,
	"is_mlc" boolean DEFAULT false NOT NULL,
	"mlc" jsonb,
	"is_isolation" boolean DEFAULT false NOT NULL,
	"is_critical" boolean DEFAULT false NOT NULL,
	"disposition" varchar(15),
	"disposition_details" jsonb,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"exit_details" jsonb,
	"exited_at" timestamp with time zone,
	"admission_request_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "er_visits_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "er_visits_status_check" CHECK ("app"."er_visits"."status" IN ('arrived', 'triaged', 'in_bay', 'under_treatment', 'observation', 'disposition_decided', 'admitted', 'discharged', 'referred', 'to_ot', 'deceased', 'lama', 'lwbs')),
	CONSTRAINT "er_visits_level_check" CHECK ("app"."er_visits"."triage_level" IS NULL OR "app"."er_visits"."triage_level" BETWEEN 1 AND 5),
	CONSTRAINT "er_visits_identity_check" CHECK ("app"."er_visits"."patient_id" IS NOT NULL OR "app"."er_visits"."temp_name" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."handovers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"from_nurse_id" uuid NOT NULL,
	"to_nurse_id" uuid,
	"patients" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"signed_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."hospital_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"subject_type" varchar(15) NOT NULL,
	"subject_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"bed_id" uuid,
	"kind" varchar(40) NOT NULL,
	"text" varchar(500) NOT NULL,
	"details" jsonb,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."hospital_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"parent_id" uuid,
	"kind" varchar(10) NOT NULL,
	"name" varchar(100) NOT NULL,
	"code" varchar(20),
	"ward_type" varchar(40),
	"room_tier" varchar(20),
	"specialities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gender_rule" varchar(10),
	"age_group" varchar(10),
	"nurse_station" varchar(60),
	"phone_extension" varchar(15),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hospital_locations_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "hospital_locations_kind_check" CHECK ("app"."hospital_locations"."kind" IN ('branch', 'block', 'floor', 'ward', 'room')),
	CONSTRAINT "hospital_locations_parent_check" CHECK (("app"."hospital_locations"."kind" = 'branch') = ("app"."hospital_locations"."parent_id" IS NULL)),
	CONSTRAINT "hospital_locations_ward_check" CHECK ("app"."hospital_locations"."kind" <> 'ward' OR "app"."hospital_locations"."ward_type" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."hospital_settings" (
	"clinic_id" uuid PRIMARY KEY NOT NULL,
	"profile" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"features" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"triage" jsonb,
	"emergency_codes" jsonb,
	"clinical" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lists" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"nhcx" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"mass_casualty_since" timestamp with time zone,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."housekeeping_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"task_type" varchar(15) NOT NULL,
	"bed_id" uuid,
	"location_id" uuid,
	"description" varchar(300),
	"is_urgent" boolean DEFAULT false NOT NULL,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"assigned_to" uuid,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photo_note" varchar(300),
	"rework_reason" varchar(30),
	"due_at" timestamp with time zone,
	"requested_by" uuid NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "housekeeping_tasks_status_check" CHECK ("app"."housekeeping_tasks"."status" IN ('pending', 'assigned', 'in_progress', 'completed', 'verified', 'rework')),
	CONSTRAINT "housekeeping_tasks_type_check" CHECK ("app"."housekeeping_tasks"."task_type" IN ('turnover', 'terminal', 'daily_round', 'spill', 'urgent'))
);
--> statement-breakpoint
CREATE TABLE "app"."icu_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"kind" varchar(12) NOT NULL,
	"label" varchar(120) NOT NULL,
	"value" varchar(200),
	"inserted_on" date,
	"source" varchar(10) DEFAULT 'manual' NOT NULL,
	"validated_at" timestamp with time zone,
	"validated_by" uuid,
	"recorded_at" timestamp with time zone NOT NULL,
	"recorded_by" uuid NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "icu_entries_context_check" CHECK ("app"."icu_entries"."er_visit_id" IS NOT NULL OR "app"."icu_entries"."admission_id" IS NOT NULL),
	CONSTRAINT "icu_entries_kind_check" CHECK ("app"."icu_entries"."kind" IN ('ventilator', 'infusion', 'line', 'score', 'flowsheet'))
);
--> statement-breakpoint
CREATE TABLE "app"."indents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"number" varchar(30) NOT NULL,
	"kind" varchar(8) DEFAULT 'ward' NOT NULL,
	"from_location_id" uuid NOT NULL,
	"to_location_id" uuid NOT NULL,
	"priority" varchar(10) DEFAULT 'routine' NOT NULL,
	"status" varchar(15) DEFAULT 'draft' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" varchar(300),
	"status_reason" varchar(300),
	"auto_raised" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"approved_by" uuid,
	"issued_by" uuid,
	"received_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "indents_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "indents_status_check" CHECK ("app"."indents"."status" IN ('draft', 'submitted', 'approved', 'rejected', 'issued', 'partly_issued', 'received', 'discrepancy', 'closed', 'cancelled')),
	CONSTRAINT "indents_kind_check" CHECK ("app"."indents"."kind" IN ('ward', 'branch'))
);
--> statement-breakpoint
CREATE TABLE "app"."insurance_case_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"stage" varchar(15) NOT NULL,
	"status" varchar(20) NOT NULL,
	"direction" varchar(4) NOT NULL,
	"amount" numeric(12, 2),
	"category" varchar(30),
	"note" text,
	"actor_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurance_case_events_direction_check" CHECK ("app"."insurance_case_events"."direction" IN ('out', 'in', 'note'))
);
--> statement-breakpoint
CREATE TABLE "app"."insurance_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"number" varchar(30) NOT NULL,
	"patient_id" uuid NOT NULL,
	"request_id" uuid,
	"admission_id" uuid,
	"payer_id" uuid NOT NULL,
	"policy_number" varchar(80),
	"beneficiary_id" varchar(80),
	"stage" varchar(15) DEFAULT 'eligibility' NOT NULL,
	"status" varchar(20) DEFAULT 'checking' NOT NULL,
	"mode" varchar(6) DEFAULT 'nhcx' NOT NULL,
	"manual_reason" varchar(40),
	"amount_requested" numeric(12, 2) DEFAULT '0' NOT NULL,
	"amount_approved" numeric(12, 2) DEFAULT '0' NOT NULL,
	"amount_settled" numeric(12, 2) DEFAULT '0' NOT NULL,
	"deductions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"owner_id" uuid,
	"due_at" timestamp with time zone,
	"exchange_reference" varchar(100),
	"cancel_reason" varchar(300),
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insurance_cases_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "insurance_cases_mode_check" CHECK ("app"."insurance_cases"."mode" IN ('nhcx', 'manual')),
	CONSTRAINT "insurance_cases_stage_check" CHECK ("app"."insurance_cases"."stage" IN ('eligibility', 'preauth', 'enhancement', 'query', 'discharge', 'settlement', 'dispute', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "app"."intake_output" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"direction" varchar(6) NOT NULL,
	"kind" varchar(30) NOT NULL,
	"volume_ml" integer NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"recorded_by" uuid NOT NULL,
	"entered_in_error" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intake_output_context_check" CHECK ("app"."intake_output"."er_visit_id" IS NOT NULL OR "app"."intake_output"."admission_id" IS NOT NULL),
	CONSTRAINT "intake_output_direction_check" CHECK ("app"."intake_output"."direction" IN ('intake', 'output')),
	CONSTRAINT "intake_output_volume_check" CHECK ("app"."intake_output"."volume_ml" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."linen_waste_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"kind" varchar(6) NOT NULL,
	"location_id" uuid,
	"category" varchar(10) NOT NULL,
	"quantity" numeric(8, 2) NOT NULL,
	"unit" varchar(6) NOT NULL,
	"handed_to" varchar(120),
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linen_waste_log_kind_check" CHECK ("app"."linen_waste_log"."kind" IN ('linen', 'waste')),
	CONSTRAINT "linen_waste_log_quantity_check" CHECK ("app"."linen_waste_log"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."maintenance_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"bed_id" uuid,
	"location_id" uuid,
	"issue" varchar(300) NOT NULL,
	"blocks_bed" boolean DEFAULT false NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"resolution" varchar(300),
	"raised_by" uuid NOT NULL,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "maintenance_tickets_status_check" CHECK ("app"."maintenance_tickets"."status" IN ('open', 'in_progress', 'resolved'))
);
--> statement-breakpoint
CREATE TABLE "app"."medication_doses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"due_at" timestamp with time zone NOT NULL,
	"status" varchar(10) DEFAULT 'scheduled' NOT NULL,
	"reason" varchar(300),
	"manual_reason" varchar(300),
	"given_at" timestamp with time zone,
	"given_by" uuid,
	"verified_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "medication_doses_status_check" CHECK ("app"."medication_doses"."status" IN ('scheduled', 'given', 'held', 'refused', 'missed')),
	CONSTRAINT "medication_doses_reason_check" CHECK ("app"."medication_doses"."status" NOT IN ('held', 'refused', 'missed') OR "app"."medication_doses"."reason" IS NOT NULL),
	CONSTRAINT "medication_doses_given_check" CHECK ("app"."medication_doses"."status" <> 'given' OR ("app"."medication_doses"."given_at" IS NOT NULL AND "app"."medication_doses"."given_by" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "app"."notification_reads" (
	"clinic_id" uuid NOT NULL,
	"notification_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"user_id" uuid,
	"permission" varchar(60),
	"priority" varchar(10) DEFAULT 'normal' NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" varchar(500),
	"href" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_target_check" CHECK ("app"."notifications"."user_id" IS NOT NULL OR "app"."notifications"."permission" IS NOT NULL),
	CONSTRAINT "notifications_priority_check" CHECK ("app"."notifications"."priority" IN ('critical', 'high', 'normal'))
);
--> statement-breakpoint
CREATE TABLE "app"."nurse_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"nurse_id" uuid NOT NULL,
	"admission_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app"."payers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"kind" varchar(15) NOT NULL,
	"nhcx_participant_id" varchar(80),
	"on_nhcx" boolean DEFAULT false NOT NULL,
	"turnaround_hours" integer DEFAULT 4 NOT NULL,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payers_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "payers_kind_check" CHECK ("app"."payers"."kind" IN ('private_insurer', 'tpa', 'government', 'corporate'))
);
--> statement-breakpoint
CREATE TABLE "app"."request_deposits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"method" varchar(15) NOT NULL,
	"reference" varchar(100),
	"receipt_number" varchar(30) NOT NULL,
	"idempotency_key" varchar(64) NOT NULL,
	"payment_id" uuid,
	"received_by" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_deposits_amount_check" CHECK ("app"."request_deposits"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."tariff_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"days" integer NOT NULL,
	"inclusions" text,
	"exclusions" text,
	"overrun_daily_rate" numeric(12, 2) DEFAULT '0' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tariff_packages_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "tariff_packages_price_check" CHECK ("app"."tariff_packages"."price" >= 0 AND "app"."tariff_packages"."days" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."tariffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"payer_id" uuid,
	"branch_id" uuid,
	"billing_basis" varchar(15) DEFAULT 'hourly' NOT NULL,
	"daily_rate" numeric(12, 2) NOT NULL,
	"minimum_hours" integer DEFAULT 24 NOT NULL,
	"grace_hours" integer DEFAULT 0 NOT NULL,
	"checkout_time" varchar(5),
	"nursing_fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"visit_fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"deposit_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"is_critical_care" boolean DEFAULT false NOT NULL,
	"effective_from" date NOT NULL,
	"retired_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tariffs_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "tariffs_basis_check" CHECK ("app"."tariffs"."billing_basis" IN ('hourly', 'cycle24', 'calendar', 'slab', 'per_use', 'package')),
	CONSTRAINT "tariffs_rate_check" CHECK ("app"."tariffs"."daily_rate" >= 0 AND "app"."tariffs"."nursing_fee" >= 0 AND "app"."tariffs"."visit_fee" >= 0 AND "app"."tariffs"."deposit_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."ward_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"batch_no" varchar(40) NOT NULL,
	"expiry" date,
	"quantity" integer DEFAULT 0 NOT NULL,
	"in_transit" integer DEFAULT 0 NOT NULL,
	"is_recalled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ward_batches_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "ward_batches_quantity_check" CHECK ("app"."ward_batches"."quantity" >= 0 AND "app"."ward_batches"."in_transit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."ward_item_levels" (
	"clinic_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"par_level" integer DEFAULT 0 NOT NULL,
	"reorder_level" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."ward_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"name" varchar(150) NOT NULL,
	"category" varchar(20) NOT NULL,
	"unit" varchar(20) DEFAULT 'unit' NOT NULL,
	"price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"chargeable" boolean DEFAULT true NOT NULL,
	"is_controlled" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ward_items_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "ward_items_category_check" CHECK ("app"."ward_items"."category" IN ('medicine', 'consumable', 'surgical', 'linen', 'equipment', 'stationery', 'controlled'))
);
--> statement-breakpoint
CREATE TABLE "app"."ward_medicine_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"admission_id" uuid NOT NULL,
	"order_id" uuid,
	"medicine" varchar(200) NOT NULL,
	"quantity" integer NOT NULL,
	"status" varchar(15) DEFAULT 'requested' NOT NULL,
	"note" varchar(300),
	"returned_quantity" integer DEFAULT 0 NOT NULL,
	"requested_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ward_medicine_requests_status_check" CHECK ("app"."ward_medicine_requests"."status" IN ('requested', 'issued', 'not_available', 'received', 'returned', 'closed')),
	CONSTRAINT "ward_medicine_requests_quantity_check" CHECK ("app"."ward_medicine_requests"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."ward_stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_by" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"approval_id" uuid,
	CONSTRAINT "ward_stock_counts_status_check" CHECK ("app"."ward_stock_counts"."status" IN ('open', 'submitted', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "app"."ward_stock_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"kind" varchar(15) NOT NULL,
	"delta" integer NOT NULL,
	"reason" varchar(30),
	"note" varchar(300),
	"er_visit_id" uuid,
	"admission_id" uuid,
	"indent_id" uuid,
	"charge_id" uuid,
	"actor_id" uuid NOT NULL,
	"witness_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ward_stock_moves_kind_check" CHECK ("app"."ward_stock_moves"."kind" IN ('receive', 'use', 'return', 'adjust', 'transfer_out', 'transfer_in', 'damage', 'issue', 'patient_return')),
	CONSTRAINT "ward_stock_moves_delta_check" CHECK ("app"."ward_stock_moves"."delta" <> 0)
);
--> statement-breakpoint
CREATE TABLE "app"."ward_vitals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"er_visit_id" uuid,
	"admission_id" uuid,
	"patient_id" uuid,
	"recorded_at" timestamp with time zone NOT NULL,
	"temperature" numeric(4, 1),
	"pulse" integer,
	"systolic" integer,
	"diastolic" integer,
	"respiratory_rate" integer,
	"spo2" integer,
	"oxygen_support" varchar(20),
	"consciousness" varchar(15),
	"pain" integer,
	"blood_sugar" integer,
	"weight" numeric(5, 1),
	"unable_reason" varchar(30),
	"source" varchar(10) DEFAULT 'manual' NOT NULL,
	"validated_at" timestamp with time zone,
	"validated_by" uuid,
	"abnormal" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"entered_in_error" boolean DEFAULT false NOT NULL,
	"error_reason" varchar(300),
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ward_vitals_context_check" CHECK ("app"."ward_vitals"."er_visit_id" IS NOT NULL OR "app"."ward_vitals"."admission_id" IS NOT NULL),
	CONSTRAINT "ward_vitals_error_check" CHECK (NOT "app"."ward_vitals"."entered_in_error" OR "app"."ward_vitals"."error_reason" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "app"."admission_charges" DROP CONSTRAINT "admission_charges_kind_check";--> statement-breakpoint
ALTER TABLE "app"."admission_payments" DROP CONSTRAINT "admission_payments_method_check";--> statement-breakpoint
ALTER TABLE "app"."admission_details" ADD CONSTRAINT "admission_details_admission_fk" FOREIGN KEY ("clinic_id","admission_id") REFERENCES "app"."admissions"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_details" ADD CONSTRAINT "admission_details_request_fk" FOREIGN KEY ("clinic_id","request_id") REFERENCES "app"."admission_requests"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_requests" ADD CONSTRAINT "admission_requests_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_requests" ADD CONSTRAINT "admission_requests_patient_fk" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "app"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_requests" ADD CONSTRAINT "admission_requests_doctor_fk" FOREIGN KEY ("clinic_id","doctor_id") REFERENCES "app"."users"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_requests" ADD CONSTRAINT "admission_requests_er_fk" FOREIGN KEY ("clinic_id","er_visit_id") REFERENCES "app"."er_visits"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_requests" ADD CONSTRAINT "admission_requests_bed_fk" FOREIGN KEY ("clinic_id","bed_id") REFERENCES "app"."beds"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."admission_requests" ADD CONSTRAINT "admission_requests_payer_fk" FOREIGN KEY ("clinic_id","payer_id") REFERENCES "app"."payers"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."approval_delegations" ADD CONSTRAINT "approval_delegations_user_fk" FOREIGN KEY ("clinic_id","delegate_id") REFERENCES "app"."users"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."approvals" ADD CONSTRAINT "approvals_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."bed_details" ADD CONSTRAINT "bed_details_bed_fk" FOREIGN KEY ("clinic_id","bed_id") REFERENCES "app"."beds"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."bed_details" ADD CONSTRAINT "bed_details_location_fk" FOREIGN KEY ("clinic_id","location_id") REFERENCES "app"."hospital_locations"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."bed_transfers" ADD CONSTRAINT "bed_transfers_admission_fk" FOREIGN KEY ("clinic_id","admission_id") REFERENCES "app"."admissions"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."crash_carts" ADD CONSTRAINT "crash_carts_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."discharge_clearances" ADD CONSTRAINT "discharge_clearances_admission_fk" FOREIGN KEY ("clinic_id","admission_id") REFERENCES "app"."admissions"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."emergency_code_events" ADD CONSTRAINT "emergency_code_events_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."er_visits" ADD CONSTRAINT "er_visits_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."er_visits" ADD CONSTRAINT "er_visits_patient_fk" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "app"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."er_visits" ADD CONSTRAINT "er_visits_doctor_fk" FOREIGN KEY ("clinic_id","doctor_id") REFERENCES "app"."users"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."er_visits" ADD CONSTRAINT "er_visits_nurse_fk" FOREIGN KEY ("clinic_id","nurse_id") REFERENCES "app"."users"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."hospital_locations" ADD CONSTRAINT "hospital_locations_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."hospital_locations" ADD CONSTRAINT "hospital_locations_parent_fk" FOREIGN KEY ("clinic_id","parent_id") REFERENCES "app"."hospital_locations"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."hospital_settings" ADD CONSTRAINT "hospital_settings_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_bed_fk" FOREIGN KEY ("clinic_id","bed_id") REFERENCES "app"."beds"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."indents" ADD CONSTRAINT "indents_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."insurance_case_events" ADD CONSTRAINT "insurance_case_events_case_fk" FOREIGN KEY ("clinic_id","case_id") REFERENCES "app"."insurance_cases"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."insurance_cases" ADD CONSTRAINT "insurance_cases_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."insurance_cases" ADD CONSTRAINT "insurance_cases_patient_fk" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "app"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."insurance_cases" ADD CONSTRAINT "insurance_cases_payer_fk" FOREIGN KEY ("clinic_id","payer_id") REFERENCES "app"."payers"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."medication_doses" ADD CONSTRAINT "medication_doses_order_fk" FOREIGN KEY ("clinic_id","order_id") REFERENCES "app"."clinical_orders"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."nurse_assignments" ADD CONSTRAINT "nurse_assignments_admission_fk" FOREIGN KEY ("clinic_id","admission_id") REFERENCES "app"."admissions"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."nurse_assignments" ADD CONSTRAINT "nurse_assignments_nurse_fk" FOREIGN KEY ("clinic_id","nurse_id") REFERENCES "app"."users"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payers" ADD CONSTRAINT "payers_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."request_deposits" ADD CONSTRAINT "request_deposits_request_fk" FOREIGN KEY ("clinic_id","request_id") REFERENCES "app"."admission_requests"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tariff_packages" ADD CONSTRAINT "tariff_packages_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tariffs" ADD CONSTRAINT "tariffs_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tariffs" ADD CONSTRAINT "tariffs_category_fk" FOREIGN KEY ("clinic_id","category_id") REFERENCES "app"."bed_categories"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_batches" ADD CONSTRAINT "ward_batches_item_fk" FOREIGN KEY ("clinic_id","item_id") REFERENCES "app"."ward_items"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_batches" ADD CONSTRAINT "ward_batches_location_fk" FOREIGN KEY ("clinic_id","location_id") REFERENCES "app"."hospital_locations"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_item_levels" ADD CONSTRAINT "ward_item_levels_item_fk" FOREIGN KEY ("clinic_id","item_id") REFERENCES "app"."ward_items"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_item_levels" ADD CONSTRAINT "ward_item_levels_location_fk" FOREIGN KEY ("clinic_id","location_id") REFERENCES "app"."hospital_locations"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_items" ADD CONSTRAINT "ward_items_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_medicine_requests" ADD CONSTRAINT "ward_medicine_requests_admission_fk" FOREIGN KEY ("clinic_id","admission_id") REFERENCES "app"."admissions"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ward_stock_moves" ADD CONSTRAINT "ward_stock_moves_batch_fk" FOREIGN KEY ("clinic_id","batch_id") REFERENCES "app"."ward_batches"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admission_details_stage_idx" ON "app"."admission_details" USING btree ("clinic_id","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "admission_requests_number_idx" ON "app"."admission_requests" USING btree ("clinic_id","number");--> statement-breakpoint
CREATE INDEX "admission_requests_status_idx" ON "app"."admission_requests" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "admission_requests_reserved_bed_idx" ON "app"."admission_requests" USING btree ("clinic_id","bed_id") WHERE "app"."admission_requests"."status" = 'bed_reserved';--> statement-breakpoint
CREATE INDEX "approvals_status_idx" ON "app"."approvals" USING btree ("clinic_id","status","requested_at");--> statement-breakpoint
CREATE INDEX "bed_details_status_idx" ON "app"."bed_details" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "bed_transfers_status_idx" ON "app"."bed_transfers" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "bed_transfers_open_idx" ON "app"."bed_transfers" USING btree ("clinic_id","admission_id") WHERE "app"."bed_transfers"."status" IN ('requested', 'bed_reserved', 'ready_to_move', 'in_transit', 'sent_out');--> statement-breakpoint
CREATE INDEX "care_plan_items_admission_idx" ON "app"."care_plan_items" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "care_plan_items_er_idx" ON "app"."care_plan_items" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
CREATE INDEX "clinical_alerts_admission_idx" ON "app"."clinical_alerts" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "clinical_alerts_er_idx" ON "app"."clinical_alerts" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
CREATE INDEX "clinical_alerts_status_idx" ON "app"."clinical_alerts" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "clinical_notes_admission_idx" ON "app"."clinical_notes" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "clinical_notes_er_idx" ON "app"."clinical_notes" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
CREATE INDEX "clinical_orders_admission_idx" ON "app"."clinical_orders" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "clinical_orders_er_idx" ON "app"."clinical_orders" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "discharge_clearances_dept_idx" ON "app"."discharge_clearances" USING btree ("clinic_id","admission_id","department");--> statement-breakpoint
CREATE INDEX "emergency_code_events_status_idx" ON "app"."emergency_code_events" USING btree ("clinic_id","status","raised_at");--> statement-breakpoint
CREATE UNIQUE INDEX "er_visits_number_idx" ON "app"."er_visits" USING btree ("clinic_id","number");--> statement-breakpoint
CREATE INDEX "er_visits_status_idx" ON "app"."er_visits" USING btree ("clinic_id","status","arrived_at");--> statement-breakpoint
CREATE INDEX "handovers_to_idx" ON "app"."handovers" USING btree ("clinic_id","to_nurse_id","received_at");--> statement-breakpoint
CREATE INDEX "hospital_events_subject_idx" ON "app"."hospital_events" USING btree ("clinic_id","subject_type","subject_id","at");--> statement-breakpoint
CREATE INDEX "hospital_events_admission_idx" ON "app"."hospital_events" USING btree ("clinic_id","admission_id","at");--> statement-breakpoint
CREATE INDEX "hospital_events_er_idx" ON "app"."hospital_events" USING btree ("clinic_id","er_visit_id","at");--> statement-breakpoint
CREATE INDEX "hospital_events_kind_idx" ON "app"."hospital_events" USING btree ("clinic_id","kind","at");--> statement-breakpoint
CREATE INDEX "hospital_locations_parent_idx" ON "app"."hospital_locations" USING btree ("clinic_id","parent_id");--> statement-breakpoint
CREATE INDEX "housekeeping_tasks_status_idx" ON "app"."housekeeping_tasks" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "icu_entries_admission_idx" ON "app"."icu_entries" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "icu_entries_er_idx" ON "app"."icu_entries" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "indents_number_idx" ON "app"."indents" USING btree ("clinic_id","number");--> statement-breakpoint
CREATE INDEX "indents_status_idx" ON "app"."indents" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "insurance_case_events_case_idx" ON "app"."insurance_case_events" USING btree ("case_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "insurance_cases_number_idx" ON "app"."insurance_cases" USING btree ("clinic_id","number");--> statement-breakpoint
CREATE INDEX "insurance_cases_stage_idx" ON "app"."insurance_cases" USING btree ("clinic_id","stage","status");--> statement-breakpoint
CREATE INDEX "intake_output_admission_idx" ON "app"."intake_output" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "intake_output_er_idx" ON "app"."intake_output" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
CREATE INDEX "maintenance_tickets_status_idx" ON "app"."maintenance_tickets" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "medication_doses_due_idx" ON "app"."medication_doses" USING btree ("clinic_id","status","due_at");--> statement-breakpoint
CREATE INDEX "medication_doses_order_idx" ON "app"."medication_doses" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_reads_pk" ON "app"."notification_reads" USING btree ("clinic_id","notification_id","user_id");--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "app"."notifications" USING btree ("clinic_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_permission_idx" ON "app"."notifications" USING btree ("clinic_id","permission","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "nurse_assignments_open_idx" ON "app"."nurse_assignments" USING btree ("clinic_id","nurse_id","admission_id") WHERE "app"."nurse_assignments"."ended_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payers_name_idx" ON "app"."payers" USING btree ("clinic_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "request_deposits_idempotency_idx" ON "app"."request_deposits" USING btree ("clinic_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "tariffs_category_idx" ON "app"."tariffs" USING btree ("clinic_id","category_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "ward_batches_key_idx" ON "app"."ward_batches" USING btree ("clinic_id","item_id","location_id","batch_no");--> statement-breakpoint
CREATE UNIQUE INDEX "ward_item_levels_pk" ON "app"."ward_item_levels" USING btree ("clinic_id","item_id","location_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ward_items_name_idx" ON "app"."ward_items" USING btree ("clinic_id","name");--> statement-breakpoint
CREATE INDEX "ward_medicine_requests_status_idx" ON "app"."ward_medicine_requests" USING btree ("clinic_id","status");--> statement-breakpoint
CREATE INDEX "ward_stock_moves_batch_idx" ON "app"."ward_stock_moves" USING btree ("batch_id","at");--> statement-breakpoint
CREATE INDEX "ward_stock_moves_admission_idx" ON "app"."ward_stock_moves" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "ward_vitals_admission_idx" ON "app"."ward_vitals" USING btree ("clinic_id","admission_id");--> statement-breakpoint
CREATE INDEX "ward_vitals_er_idx" ON "app"."ward_vitals" USING btree ("clinic_id","er_visit_id");--> statement-breakpoint
ALTER TABLE "app"."admission_charges" ADD CONSTRAINT "admission_charges_kind_check" CHECK ("app"."admission_charges"."kind" IN ('doctor', 'nursing', 'procedure', 'ot', 'lab', 'imaging', 'pharmacy', 'consumable', 'equipment', 'oxygen', 'blood', 'diet', 'ambulance', 'package', 'tax', 'other'));--> statement-breakpoint
ALTER TABLE "app"."admission_payments" ADD CONSTRAINT "admission_payments_method_check" CHECK ("app"."admission_payments"."method" IN ('cash', 'upi', 'card', 'bank', 'cheque', 'payer', 'deposit', 'other'));