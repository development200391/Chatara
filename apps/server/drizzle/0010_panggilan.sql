CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"caller_id" uuid NOT NULL,
	"caller_device_id" uuid NOT NULL,
	"callee_id" uuid NOT NULL,
	"callee_device_id" uuid,
	"answered_at" timestamp with time zone,
	CONSTRAINT "calls_caller_id_unique" UNIQUE("caller_id"),
	CONSTRAINT "calls_callee_id_unique" UNIQUE("callee_id")
);
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_caller_id_users_id_fk" FOREIGN KEY ("caller_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_caller_device_id_devices_id_fk" FOREIGN KEY ("caller_device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_callee_id_users_id_fk" FOREIGN KEY ("callee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_callee_device_id_devices_id_fk" FOREIGN KEY ("callee_device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;