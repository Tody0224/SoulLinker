import { pgTable, text, timestamp, jsonb, index } from 'drizzle-orm/pg-core';

export const usersTable = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  usernameLower: text('username_lower').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull()
});

export const roomsTable = pgTable(
  'rooms',
  {
    id: text('id').primaryKey(),
    roomKey: text('room_key').notNull().unique(),
    format: text('format').notNull().default('coop2_story'),
    gameVersion: text('game_version').notNull().default('emerald'),
    hostUserId: text('host_user_id').notNull().default(''),
    hostName: text('host_name').notNull().default('Host'),
    passwordHash: text('password_hash'),
    rules: jsonb('rules').notNull(),
    randomizer: jsonb('randomizer').notNull(),
    players: jsonb('players').notNull(),
    routes: jsonb('routes').notNull(),
    teamRoutes: jsonb('team_routes').notNull(),
    auditLog: jsonb('audit_log').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull()
  },
  (table) => ({
    updatedAtIdx: index('rooms_updated_at_idx').on(table.updatedAt)
  })
);
