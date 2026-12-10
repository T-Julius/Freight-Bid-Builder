import { pgTable, serial, text, integer, timestamp, customType } from "drizzle-orm/pg-core";
import { usersTable } from "./freightbid";

// Uploaded photo bytes, stored in Postgres so the app needs no separate file storage service.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const blobsTable = pgTable("freightbid_blobs", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  objectPath: text("object_path").notNull().unique(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  data: bytea("data"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
