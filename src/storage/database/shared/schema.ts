import { pgTable, serial, varchar, timestamp, jsonb, index } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

// 仓位管理器云端快照表 — 用户模式，每用户独立数据
export const portfolioSnapshots = pgTable(
  "portfolio_snapshots",
  {
    id: serial().primaryKey(),
    user_id: varchar("user_id", { length: 128 }),
    data_key: varchar("data_key", { length: 64 }).notNull().default("shared"),
    data: jsonb("data").notNull(),
    created_at: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("portfolio_snapshots_user_id_idx").on(table.user_id),
    index("portfolio_snapshots_updated_at_idx").on(table.updated_at),
  ]
);
