CREATE TABLE "key_backups" (
	"user_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"group_id" text NOT NULL,
	"first_index" integer NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "key_backups_user_id_sender_id_group_id_pk" PRIMARY KEY("user_id","sender_id","group_id")
);
--> statement-breakpoint
ALTER TABLE "key_backups" ADD CONSTRAINT "key_backups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;