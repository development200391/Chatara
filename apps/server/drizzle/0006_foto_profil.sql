ALTER TABLE "conversations" ALTER COLUMN "avatar_key" SET DATA TYPE uuid USING "avatar_key"::uuid;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "avatar_key" SET DATA TYPE uuid USING "avatar_key"::uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_avatar_key_files_id_fk" FOREIGN KEY ("avatar_key") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_key_files_id_fk" FOREIGN KEY ("avatar_key") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_avatar_key_idx" ON "conversations" USING btree ("avatar_key");--> statement-breakpoint
CREATE INDEX "users_avatar_key_idx" ON "users" USING btree ("avatar_key");