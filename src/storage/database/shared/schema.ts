import { pgTable, serial, varchar, timestamp, jsonb, index } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

// 仓位管理器云端快照表 — 每设备一条记录，upsert 同步
export const portfolioSnapshots = pgTable(
  "portfolio_snapshots",
  {
    id: serial().primaryKey(),
    device_id: varchar("device_id", { length: 64 }).notNull().unique(),
    data: jsonb("data").notNull(),
    created_at: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("portfolio_snapshots_device_id_idx").on(table.device_id),
    index("portfolio_snapshots_updated_at_idx").on(table.updated_at),
  ]
);
