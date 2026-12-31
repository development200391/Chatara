CREATE TABLE "device_keys" (
	"device_id" uuid PRIMARY KEY NOT NULL,
	"account_key" text NOT NULL,
	"identity_key" text NOT NULL,
	"signing_key" text NOT NULL,
	"certificate" text NOT NULL,
	"fallback" jsonb
);
--> statement-breakpoint
CREATE TABLE "envelopes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"device_id" uuid NOT NULL,
	"sender_device_id" uuid NOT NULL,
	"type" smallint NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prekeys" (
	"device_id" uuid NOT NULL,
	"key" text NOT NULL,
	"signature" text NOT NULL,
	CONSTRAINT "prekeys_device_id_key_pk" PRIMARY KEY("device_id","key")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "account_key" text;--> statement-breakpoint
ALTER TABLE "device_keys" ADD CONSTRAINT "device_keys_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envelopes" ADD CONSTRAINT "envelopes_device_id_device_keys_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device_keys"("device_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envelopes" ADD CONSTRAINT "envelopes_sender_device_id_device_keys_device_id_fk" FOREIGN KEY ("sender_device_id") REFERENCES "public"."device_keys"("device_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prekeys" ADD CONSTRAINT "prekeys_device_id_device_keys_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."device_keys"("device_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "envelopes_device_id_idx" ON "envelopes" USING btree ("device_id","id");--> statement-breakpoint
CREATE INDEX "envelopes_sender_device_id_idx" ON "envelopes" USING btree ("sender_device_id");